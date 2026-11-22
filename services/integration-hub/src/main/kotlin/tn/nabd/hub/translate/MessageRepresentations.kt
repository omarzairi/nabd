package tn.nabd.hub.translate

import com.google.protobuf.InvalidProtocolBufferException
import tn.nabd.cnam.v1.CnamFault
import tn.nabd.hub.adapters.inbound.grpc.CoverageProtoTranslator
import tn.nabd.hub.adapters.outbound.soap.CnamJaxbTranslator
import tn.nabd.hub.adapters.outbound.soap.CnamSoapMessageTranslator
import tn.nabd.hub.adapters.outbound.soap.CnamXmlCodec
import tn.nabd.hub.adapters.outbound.soap.SoapEnvelopeCodec
import tn.nabd.hub.adapters.outbound.soap.XmlSupport
import tn.nabd.hub.application.CoverageRules
import tn.nabd.hub.domain.BusinessMessage
import tn.nabd.hub.domain.CareSheet
import tn.nabd.hub.domain.CnamErrorCode
import tn.nabd.hub.domain.CoverageResult
import tn.nabd.hub.domain.CoverageStatus
import tn.nabd.hub.domain.MessageType
import tn.nabd.hub.domain.PatientRef
import tn.nabd.hub.domain.UntranslatableMessageException
import org.w3c.dom.Element
import java.util.Base64

/** The Protobuf representation of a message: binary (base64) and canonical ProtoJSON. */
data class ProtobufRepresentation(val messageName: String, val base64: String, val json: String)

/**
 * The **Message Translators** of the translation lab: one reader and one writer per representation
 * (SOAP envelope, XML element of `cnam.xsd`, business JSON, Protobuf), all going through the business message.
 * Pure functions: nothing here calls the CNAM.
 */
class MessageRepresentations(
    private val xml: CnamXmlCodec,
    private val envelopes: SoapEnvelopeCodec,
    private val soap: CnamSoapMessageTranslator,
) {

    // --- Readers (used by the Normalizer) ----------------------------------------------------------------------------

    fun fromSoapXml(type: MessageType, payload: String): BusinessMessage {
        val message = envelopes.parse(payload)
        val element = message.payload ?: message.fault?.detail
            ?: throw UntranslatableMessageException("Faute SOAP sans détail cnamFault : rien à traduire.")
        return fromElement(type, element)
    }

    fun fromXml(type: MessageType, payload: String): BusinessMessage = fromElement(type, XmlSupport.parse(payload).documentElement)

    private fun fromElement(type: MessageType, element: Element): BusinessMessage {
        if (element.localName == "cnamFault") {
            if (type != MessageType.CHECK_COVERAGE_RESPONSE) {
                throw UntranslatableMessageException("Une faute CNAM ne se traduit que pour CHECK_COVERAGE_RESPONSE (statuts CLOSED / UNKNOWN).")
            }
            val fault = soap.cnamFault(element)
                ?: throw UntranslatableMessageException("Le message XML n'est pas valide pour le schéma cnam.xsd : cnamFault illisible.")
            return coverageFromFault(fault)
        }
        if (element.localName != type.xmlElement) {
            throw UntranslatableMessageException(
                "Le message fourni (élément ${element.localName}) ne correspond pas au messageType $type (élément ${type.xmlElement} attendu).",
            )
        }
        return soap.fromPayload(element)
    }

    /** Ruling R11 applied to a fault of `verifierDroitsCNAM`: the fault is a coverage status, not an error. */
    private fun coverageFromFault(fault: CnamFault): CoverageResult = CoverageRules.fromFault(
        patient = PatientRef(cnamIdentifier = fault.identifiantUnique),
        prestationType = null,
        code = CnamErrorCode.of(fault.codeErreur.value())!!,
        message = fault.message,
        at = fault.horodatage,
    )

    fun fromBusinessJson(type: MessageType, payload: String): BusinessMessage =
        CoverageProtoTranslator.toDomain(BusinessJson.parse(payload, CoverageProtoTranslator.defaultInstance(type)))

    fun fromProtobuf(type: MessageType, base64: String): BusinessMessage {
        val bytes = try {
            Base64.getDecoder().decode(base64.trim())
        } catch (e: IllegalArgumentException) {
            throw UntranslatableMessageException("Le payload Protobuf doit être encodé en base64.", e)
        }
        return try {
            CoverageProtoTranslator.toDomain(CoverageProtoTranslator.defaultInstance(type).parserForType.parseFrom(bytes))
        } catch (e: InvalidProtocolBufferException) {
            throw UntranslatableMessageException("Le payload n'est pas un message ${type.protoFullName} valide : ${e.message}", e)
        }
    }

    // --- Writers (used by the fan-out Message Translator) ------------------------------------------------------------

    /** XML element of `cnam.xsd`. A coverage without known rights is, on the CNAM side, a fault detail. */
    fun toXml(message: BusinessMessage): String = when {
        // The certified document is rendered verbatim: only the CNAM can produce its signature.
        message is CareSheet && message.signedDocument != null -> message.signedDocument
        message is CoverageResult && isFaultOnCnamSide(message) -> xml.toXml(faultOf(message))
        else -> xml.toXml(CnamJaxbTranslator.toJaxb(message))
    }

    fun toSoapXml(message: BusinessMessage, xmlRepresentation: String): String =
        if (message is CoverageResult && isFaultOnCnamSide(message)) {
            envelopes.faultEnvelope(faultReason(message), xmlRepresentation)
        } else {
            envelopes.wrap(xmlRepresentation)
        }

    fun toProtobuf(message: BusinessMessage): ProtobufRepresentation {
        val proto = CoverageProtoTranslator.toProto(message)
        return ProtobufRepresentation(
            messageName = proto.descriptorForType.fullName,
            base64 = Base64.getEncoder().encodeToString(proto.toByteArray()),
            json = BusinessJson.protoJson(proto),
        )
    }

    fun toBusinessJson(message: BusinessMessage): String = BusinessJson.toBusinessJson(CoverageProtoTranslator.toProto(message))

    private fun isFaultOnCnamSide(result: CoverageResult) = result.status == CoverageStatus.UNKNOWN || result.pathway == null

    private fun faultOf(result: CoverageResult): CnamFault = CnamJaxbTranslator.faultOf(
        code = result.cnamErrorCode ?: if (result.status == CoverageStatus.UNKNOWN) CnamErrorCode.ASSURE_INCONNU else CnamErrorCode.DROITS_FERMES,
        text = faultReason(result),
        cnamIdentifier = result.patient.cnamIdentifier,
        at = result.checkedAt,
    )

    private fun faultReason(result: CoverageResult): String = when {
        result.status == CoverageStatus.UNKNOWN -> "Aucun assuré social ne correspond à ce patient."
        result.cnamErrorCode == CnamErrorCode.CARTE_EXPIREE -> "La carte de soins est expirée à la date des soins."
        else -> "Droits fermés à la date des soins" + (result.closureReason?.let { " (motif : ${it.cnamCode})." } ?: ".")
    }
}
