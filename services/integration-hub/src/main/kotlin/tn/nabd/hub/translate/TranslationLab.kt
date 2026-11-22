package tn.nabd.hub.translate

import org.apache.camel.CamelExecutionException
import org.apache.camel.ProducerTemplate
import tn.nabd.hub.domain.MessageType
import tn.nabd.hub.domain.UntranslatableMessageException
import tn.nabd.hub.routes.AppliedPattern
import tn.nabd.hub.routes.HubRoutes
import tn.nabd.hub.routes.hubFailure

/** Representations accepted and produced by the translation lab (OpenAPI `SourceContentType`). */
enum class SourceContentType(val mediaType: String, val label: String) {
    SOAP_XML("application/soap+xml", "SOAP"),
    XML("application/xml", "XML"),
    JSON("application/json", "JSON"),
    FHIR_JSON("application/fhir+json", "FHIR"),
    PROTOBUF("application/x-protobuf", "Protobuf");

    companion object {
        fun of(mediaType: String): SourceContentType? = entries.firstOrNull { it.mediaType == mediaType }
    }
}

data class TranslationJob(val source: SourceContentType, val messageType: MessageType, val payload: String)

/** The same business message in every representation, and the patterns applied to get there. */
data class TranslationResult(
    val messageType: MessageType,
    val source: SourceContentType,
    val soapXml: String,
    val xml: String,
    val json: String,
    val fhirJson: String,
    val protobuf: ProtobufRepresentation,
    val patterns: List<AppliedPattern>,
)

/**
 * Translation lab (`POST /translate`): runs one message through the mediation routes
 * `normalizer → content-enricher → message-translator` and returns all its representations.
 * Pure: the CNAM is never called.
 */
class TranslationLab(private val producer: ProducerTemplate) {

    fun translate(job: TranslationJob): TranslationResult = try {
        producer.requestBody(HubRoutes.TRANSLATION_LAB, job, TranslationResult::class.java)
            ?: throw UntranslatableMessageException("Traduction impossible : aucune représentation produite.")
    } catch (e: CamelExecutionException) {
        throw e.hubFailure()
    }
}
