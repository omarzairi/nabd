package tn.nabd.hub.adapters.inbound.rest

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParseException
import com.google.gson.JsonParser
import jakarta.servlet.http.HttpServletRequest
import org.slf4j.LoggerFactory
import org.springframework.http.MediaType
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.ExceptionHandler
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RestController
import org.springframework.web.bind.annotation.RestControllerAdvice
import tn.nabd.hub.application.CnamHealth
import tn.nabd.hub.domain.InvalidRequestException
import tn.nabd.hub.domain.MessageType
import tn.nabd.hub.domain.PatientNotFoundException
import tn.nabd.hub.domain.UntranslatableMessageException
import tn.nabd.hub.security.Roles
import tn.nabd.hub.translate.JsonText
import tn.nabd.hub.translate.SourceContentType
import tn.nabd.hub.translate.TranslationJob
import tn.nabd.hub.translate.TranslationLab
import tn.nabd.hub.translate.TranslationResult

/** Translation lab (`POST /translate`): one message in, all its representations and the applied patterns out. */
@RestController
class TranslateController(private val lab: TranslationLab) {

    @PostMapping("/translate", produces = [MediaType.APPLICATION_JSON_VALUE])
    fun translate(@RequestBody body: String, request: HttpServletRequest): ResponseEntity<String> {
        SecurityFilter.principal(request, Roles.MEDECIN, Roles.INFIRMIER, Roles.ADMIN, Roles.SERVICE)
        val job = parse(body)
        val started = System.nanoTime()
        val result = try {
            lab.translate(job)
        } catch (e: PatientNotFoundException) {
            // The lab needs the patient directory to switch between platform id and CNAM identifier.
            throw UntranslatableMessageException(e.message!!, e)
        }
        val durationMs = (System.nanoTime() - started) / 1_000_000
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(render(result, durationMs))
    }

    private fun parse(body: String): TranslationJob {
        val json = try {
            JsonParser.parseString(body).takeIf { it.isJsonObject }?.asJsonObject
        } catch (e: JsonParseException) {
            null
        } ?: throw InvalidRequestException("Le corps de la requête doit être un objet JSON.")
        (json.keySet() - FIELDS).firstOrNull()?.let { throw InvalidRequestException("Champ inconnu : $it.") }
        fun text(name: String): String = json.get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString
            ?: throw InvalidRequestException("Le champ $name est obligatoire.")
        val source = text("sourceContentType").let {
            SourceContentType.of(it) ?: throw InvalidRequestException("Type de contenu source non pris en charge : $it.")
        }
        val type = text("messageType").let { name ->
            MessageType.entries.firstOrNull { it.name == name } ?: throw InvalidRequestException("messageType inconnu : $name.")
        }
        val payload = text("payload")
        if (payload.isEmpty() || payload.length > MAX_PAYLOAD) {
            throw InvalidRequestException("Le champ payload doit contenir entre 1 et $MAX_PAYLOAD caractères.")
        }
        return TranslationJob(source, type, payload)
    }

    private fun render(result: TranslationResult, durationMs: Long): String = renderTree(result, durationMs).let(JsonText::render)

    private fun renderTree(result: TranslationResult, durationMs: Long): JsonObject = JsonObject().apply {
        addProperty("messageType", result.messageType.name)
        addProperty("sourceContentType", result.source.mediaType)
        add(
            "representations",
            JsonObject().apply {
                addProperty("soapXml", result.soapXml)
                addProperty("xml", result.xml)
                add("json", JsonParser.parseString(result.json))
                add("fhirJson", JsonParser.parseString(result.fhirJson))
                add(
                    "protobuf",
                    JsonObject().apply {
                        addProperty("messageName", result.protobuf.messageName)
                        addProperty("base64", result.protobuf.base64)
                        add("json", JsonParser.parseString(result.protobuf.json))
                    },
                )
            },
        )
        add(
            "patterns",
            JsonArray().apply {
                result.patterns.forEach { pattern ->
                    add(JsonObject().apply { addProperty("name", pattern.name.name); addProperty("description", pattern.description) })
                }
            },
        )
        addProperty("durationMs", durationMs)
    }

    private companion object {
        val FIELDS = setOf("sourceContentType", "messageType", "payload")
        const val MAX_PAYLOAD = 262_144
    }
}

/** Health probes (unauthenticated): liveness checks nothing, readiness checks the CNAM dependency. */
@RestController
class HealthController(private val cnam: CnamHealth) {

    @GetMapping("/health/live", produces = [MediaType.APPLICATION_JSON_VALUE])
    fun live(): String = """{"status":"UP"}"""

    @GetMapping("/health/ready")
    fun ready(): ResponseEntity<String> {
        val detail = when {
            cnam.isCircuitOpen() -> "Le disjoncteur du service SOAP de la CNAM est ouvert."
            !cnam.isReachable() -> "Le service SOAP de la CNAM est injoignable."
            else -> return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON)
                .body("""{"status":"UP","checks":{"cnam-soap":"UP"}}""")
        }
        return HttpErrors.render(
            HttpError(503, org.hl7.fhir.r5.model.OperationOutcome.IssueType.TRANSIENT, "NOT_READY", "not-ready", "Service non prêt", detail),
            "/health/ready",
        )
    }
}

/** Renders every failure of the HTTP façade in the format of the path: OperationOutcome or problem+json. */
@RestControllerAdvice
class HttpErrorAdvice(private val cnam: CnamHealth) {

    private val log = LoggerFactory.getLogger(javaClass)

    @ExceptionHandler(Exception::class)
    fun handle(error: Exception, request: HttpServletRequest): ResponseEntity<String> =
        HttpErrors.render(HttpErrors.of(error, cnam.retryAfterSeconds(), log), request.requestURI)
}
