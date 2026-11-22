package tn.nabd.hub.routes

import org.apache.camel.Exchange
import tn.nabd.hub.domain.BusinessMessage
import tn.nabd.hub.domain.IntegrationPattern
import tn.nabd.hub.domain.UntranslatableMessageException
import tn.nabd.hub.fhir.CanonicalFhirCodec
import tn.nabd.hub.fhir.CanonicalMessage
import tn.nabd.hub.fhir.FhirJson
import tn.nabd.hub.translate.MessageRepresentations
import tn.nabd.hub.translate.SourceContentType
import tn.nabd.hub.translate.TranslationJob
import tn.nabd.hub.translate.TranslationResult

/**
 * **Normalizer** (EIP): messages arriving in different formats are routed by a **Content-Based Router** to the
 * translator of their format, and all leave in the same canonical form (FHIR R5).
 */
class NormalizerRoute(
    private val codec: CanonicalFhirCodec,
    private val representations: MessageRepresentations,
) : HubRouteBuilder() {

    override fun configure() {
        quietErrorHandler()

        from(HubRoutes.NORMALIZER)
            .routeId("normalizer.to-canonical-fhir")
            .process { exchange ->
                val job = exchange.body<TranslationJob>()
                exchange.message.setHeader(HubRoutes.SOURCE_CONTENT_TYPE, job.source.mediaType)
                exchange.applied(
                    IntegrationPattern.NORMALIZER,
                    "Détection du format source (${job.source.label}) et conversion vers le modèle canonique.",
                )
                exchange.applied(
                    IntegrationPattern.CONTENT_BASED_ROUTER,
                    "Aiguillage vers le traducteur du type de contenu ${job.source.mediaType}.",
                )
            }
            .choice().id("content-based-router.source-content-type")
            .`when`(header(HubRoutes.SOURCE_CONTENT_TYPE).isEqualTo(SourceContentType.SOAP_XML.mediaType))
            .to(HubRoutes.normalizerBranch("soap-xml"))
            .`when`(header(HubRoutes.SOURCE_CONTENT_TYPE).isEqualTo(SourceContentType.XML.mediaType))
            .to(HubRoutes.normalizerBranch("xml"))
            .`when`(header(HubRoutes.SOURCE_CONTENT_TYPE).isEqualTo(SourceContentType.JSON.mediaType))
            .to(HubRoutes.normalizerBranch("json"))
            .`when`(header(HubRoutes.SOURCE_CONTENT_TYPE).isEqualTo(SourceContentType.FHIR_JSON.mediaType))
            .to(HubRoutes.normalizerBranch("fhir-json"))
            .`when`(header(HubRoutes.SOURCE_CONTENT_TYPE).isEqualTo(SourceContentType.PROTOBUF.mediaType))
            .to(HubRoutes.normalizerBranch("protobuf"))
            .otherwise()
            .process { throw UntranslatableMessageException("Type de contenu source non pris en charge.") }
            .end()
            .process { exchange ->
                val canonical = exchange.body<CanonicalMessage>()
                exchange.applied(
                    IntegrationPattern.CANONICAL_DATA_MODEL,
                    "Représentation pivot en FHIR R5 (${canonical.resource.fhirType()}).",
                )
            }.id("canonical-data-model.pivot")

        branch("soap-xml") { job -> representations.fromSoapXml(job.messageType, job.payload) }
        branch("xml") { job -> representations.fromXml(job.messageType, job.payload) }
        branch("json") { job -> representations.fromBusinessJson(job.messageType, job.payload) }
        branch("protobuf") { job -> representations.fromProtobuf(job.messageType, job.payload) }
        // FHIR input is already canonical; it is still decoded and re-encoded so that the pivot is normalised.
        branch("fhir-json") { job -> codec.fromCanonical(job.messageType, FhirJson.parse(job.payload)) }
    }

    private fun branch(name: String, read: (TranslationJob) -> BusinessMessage) {
        from(HubRoutes.normalizerBranch(name))
            .routeId("normalizer.$name")
            .process { exchange ->
                val job = exchange.body<TranslationJob>()
                exchange.message.body = codec.toCanonical(read(job))
            }
    }
}

/**
 * **Message Translator** (EIP), fan-out form: the canonical message is translated into every representation the
 * platform speaks — SOAP envelope, XML, business JSON, FHIR JSON, Protobuf.
 */
class MessageTranslatorRoute(
    private val codec: CanonicalFhirCodec,
    private val representations: MessageRepresentations,
) : HubRouteBuilder() {

    override fun configure() {
        quietErrorHandler()

        from(HubRoutes.TRANSLATION_LAB)
            .routeId("translation-lab")
            .setProperty(JOB, body())
            .to(HubRoutes.NORMALIZER)
            .to(HubRoutes.CONTENT_ENRICHER)
            .to(HubRoutes.MESSAGE_TRANSLATOR_FAN_OUT)

        from(HubRoutes.MESSAGE_TRANSLATOR_FAN_OUT)
            .routeId("message-translator.canonical-to-all-representations")
            .process(::translateToAll)
    }

    private fun translateToAll(exchange: Exchange) {
        val canonical = exchange.body<CanonicalMessage>()
        val job = exchange.getProperty(JOB, TranslationJob::class.java) ?: error("Tâche de traduction absente de l'échange.")
        val message = codec.fromCanonical(canonical)
        val xml = representations.toXml(message)
        exchange.applied(IntegrationPattern.MESSAGE_TRANSLATOR, "Traduction du modèle canonique vers SOAP, XML, JSON et Protobuf.")
        exchange.applied(
            IntegrationPattern.ANTI_CORRUPTION_LAYER,
            "Le vocabulaire français de la CNAM reste confiné à la représentation SOAP/XML.",
        )
        exchange.message.body = TranslationResult(
            messageType = canonical.type,
            source = job.source,
            soapXml = representations.toSoapXml(message, xml),
            xml = xml,
            json = representations.toBusinessJson(message),
            fhirJson = FhirJson.encode(canonical.resource),
            protobuf = representations.toProtobuf(message),
            patterns = exchange.appliedPatterns(),
        )
    }

    private companion object {
        const val JOB = "NabdTranslationJob"
    }
}
