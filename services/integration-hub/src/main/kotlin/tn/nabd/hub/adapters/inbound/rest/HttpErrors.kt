package tn.nabd.hub.adapters.inbound.rest

import com.google.gson.JsonObject
import org.hl7.fhir.r5.model.OperationOutcome
import org.hl7.fhir.r5.model.OperationOutcome.IssueSeverity
import org.hl7.fhir.r5.model.OperationOutcome.IssueType
import org.slf4j.Logger
import org.slf4j.MDC
import org.springframework.http.HttpHeaders
import org.springframework.http.MediaType
import org.springframework.http.ResponseEntity
import org.springframework.web.ErrorResponse
import tn.nabd.hub.domain.CnamBusinessFault
import tn.nabd.hub.domain.CnamErrorCode
import tn.nabd.hub.domain.CnamTimeoutException
import tn.nabd.hub.domain.CnamUnavailableException
import tn.nabd.hub.domain.HubException
import tn.nabd.hub.domain.InvalidRequestException
import tn.nabd.hub.domain.PatientNotFoundException
import tn.nabd.hub.domain.UntranslatableMessageException
import tn.nabd.hub.fhir.FhirJson
import tn.nabd.hub.fhir.NabdSystems
import tn.nabd.hub.fhir.concept
import tn.nabd.hub.security.AccessDeniedException
import tn.nabd.hub.security.AuthenticationException

/** One error, before it is rendered as an `OperationOutcome` (under `/fhir/`) or an RFC 9457 problem (elsewhere). */
data class HttpError(
    val status: Int,
    val issueType: IssueType,
    /** Stable machine-readable code of the problem (`Problem.code`). */
    val code: String,
    /** Last path segment of the problem type URI. */
    val problemType: String,
    val title: String,
    val detail: String,
    val cnamErrorCode: CnamErrorCode? = null,
    val retryAfterSeconds: Long? = null,
)

/**
 * Error contract of the HTTP façade (contracts/openapi/integration-hub.v1.yaml, mapping-cnam.md §7):
 * `OperationOutcome` (`application/fhir+json`) under `/fhir/`, `application/problem+json` everywhere else.
 */
object HttpErrors {

    val FHIR_JSON: MediaType = MediaType.parseMediaType("application/fhir+json")
    const val FHIR_JSON_VALUE = "application/fhir+json"

    /** Reason of a patient id unknown to the platform, on every protocol (the CNAM's own code is ASSURE_INCONNU). */
    const val PATIENT_NOT_FOUND = "PATIENT_NOT_FOUND"
    const val HUB_ERROR_SYSTEM = "https://nabd.tn/fhir/CodeSystem/hub-code-erreur"

    fun isFhirPath(path: String): Boolean = path.startsWith("/fhir/") || path == "/fhir"

    fun of(error: Throwable, retryAfterSeconds: Long, log: Logger): HttpError = when (error) {
        is AuthenticationException ->
            HttpError(401, IssueType.LOGIN, "UNAUTHENTICATED", "unauthenticated", "Authentification requise", error.message!!)
        is AccessDeniedException ->
            HttpError(403, IssueType.FORBIDDEN, "FORBIDDEN", "forbidden", "Accès refusé", error.message!!)
        is PatientNotFoundException ->
            HttpError(404, IssueType.NOTFOUND, "PATIENT_NOT_FOUND", "not-found", "Patient introuvable", error.message!!)
        is CnamBusinessFault -> when (error.code) {
            CnamErrorCode.ASSURE_INCONNU ->
                HttpError(404, IssueType.NOTFOUND, error.code.name, "not-found", "Assuré inconnu", error.message!!, error.code)
            CnamErrorCode.PRESTATAIRE_NON_CONVENTIONNE ->
                HttpError(403, IssueType.FORBIDDEN, error.code.name, "forbidden", "Accès refusé", error.message!!, error.code)
            else ->
                HttpError(422, IssueType.BUSINESSRULE, error.code.name, "business-rule", "Rejet métier de la CNAM", error.message!!, error.code)
        }
        is CnamUnavailableException -> HttpError(
            503, IssueType.TRANSIENT, "CNAM_UNAVAILABLE", "cnam-unavailable", "CNAM indisponible", error.message!!,
            retryAfterSeconds = retryAfterSeconds,
        )
        is tn.nabd.hub.domain.CnamProtocolException -> {
            log.error("Réponse CNAM intraduisible : {}", error.message)
            HttpError(
                503, IssueType.TRANSIENT, "CNAM_PROTOCOL_ERROR", "cnam-unavailable", "CNAM indisponible",
                "La réponse de la CNAM n'a pas pu être traduite.", retryAfterSeconds = retryAfterSeconds,
            )
        }
        is CnamTimeoutException ->
            HttpError(504, IssueType.TIMEOUT, "CNAM_TIMEOUT", "cnam-timeout", "Délai dépassé", error.message!!)
        is InvalidRequestException ->
            HttpError(400, IssueType.INVALID, "VALIDATION_ERROR", "validation-error", "Requête invalide", error.message!!)
        is UntranslatableMessageException -> HttpError(
            422, IssueType.INVALID, "UNTRANSLATABLE_MESSAGE", "untranslatable-message", "Message non traduisible", error.message!!,
        )
        is PayloadTooLargeException -> HttpError(
            413, IssueType.INVALID, "PAYLOAD_TOO_LARGE", "payload-too-large", "Corps de requête trop volumineux", error.message!!,
        )
        is org.springframework.http.converter.HttpMessageNotReadableException ->
            // The bounded body reader fails with PayloadTooLargeException, which Spring wraps as "not readable".
            generateSequence<Throwable>(error) { it.cause }.filterIsInstance<PayloadTooLargeException>().firstOrNull()
                ?.let { of(it, retryAfterSeconds, log) }
                ?: HttpError(400, IssueType.INVALID, "VALIDATION_ERROR", "validation-error", "Requête invalide", "Le corps de la requête est absent ou illisible.")
        is ErrorResponse -> {
            val status = error.statusCode.value()
            when {
                status == 404 -> HttpError(404, IssueType.NOTFOUND, "NOT_FOUND", "not-found", "Ressource introuvable", "Aucune ressource à cette adresse.")
                status in 400..499 ->
                    HttpError(status, IssueType.INVALID, "VALIDATION_ERROR", "validation-error", "Requête invalide", "La requête est mal formée ou incomplète.")
                else -> internal(error, log)
            }
        }
        else -> internal(error, log)
    }

    private fun internal(error: Throwable, log: Logger): HttpError {
        if (error is HubException) log.error("Erreur de médiation : {}", error.message) else log.error("Erreur inattendue", error)
        return HttpError(500, IssueType.EXCEPTION, "INTERNAL_ERROR", "internal-error", "Erreur interne", "Une erreur inattendue est survenue.")
    }

    fun render(error: HttpError, path: String): ResponseEntity<String> {
        val fhir = isFhirPath(path)
        val builder = ResponseEntity.status(error.status)
            .contentType(if (fhir) FHIR_JSON else MediaType.APPLICATION_PROBLEM_JSON)
        error.retryAfterSeconds?.let { builder.header(HttpHeaders.RETRY_AFTER, it.toString()) }
        if (error.status == 401) builder.header(HttpHeaders.WWW_AUTHENTICATE, "Bearer")
        return builder.body(if (fhir) operationOutcome(error) else problem(error, path))
    }

    fun operationOutcome(error: HttpError): String = FhirJson.encode(
        OperationOutcome().apply {
            addIssue().apply {
                severity = if (error.status >= 500 && error.issueType == IssueType.EXCEPTION) IssueSeverity.FATAL else IssueSeverity.ERROR
                code = error.issueType
                error.cnamErrorCode?.let { details = concept(NabdSystems.ERROR_CODE, it.name) }
                // Unknown to the platform (not to the CNAM): same reason as gRPC ErrorInfo and Problem.code.
                if (error.code == PATIENT_NOT_FOUND) details = concept(HUB_ERROR_SYSTEM, PATIENT_NOT_FOUND)
                diagnostics = error.detail
            }
        },
    )

    fun problem(error: HttpError, path: String): String = tn.nabd.hub.translate.JsonText.render(
        JsonObject().apply {
            addProperty("type", "https://nabd.tn/problems/${error.problemType}")
            addProperty("title", error.title)
            addProperty("status", error.status)
            addProperty("detail", error.detail)
            addProperty("instance", path)
            addProperty("code", error.code)
            traceId()?.let { addProperty("traceId", it) }
        },
    )

    /** W3C trace id of the current request: set by the OpenTelemetry agent, else taken from `traceparent`. */
    fun traceId(): String? = MDC.get("trace_id") ?: MDC.get("traceparent")?.split('-')?.getOrNull(1)
}
