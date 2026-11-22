package tn.nabd.hub.adapters.outbound.soap

import org.w3c.dom.Element
import tn.nabd.cnam.v1.CnamFault
import tn.nabd.cnam.v1.EmettreFeuilleDeSoinsResponse
import tn.nabd.hub.domain.BusinessMessage
import tn.nabd.hub.domain.CnamBusinessFault
import tn.nabd.hub.domain.CnamErrorCode
import tn.nabd.hub.domain.CnamOperation
import tn.nabd.hub.domain.CnamProtocolException
import tn.nabd.hub.domain.MessageType
import tn.nabd.hub.domain.UntranslatableMessageException
import javax.xml.crypto.dsig.XMLSignature

/**
 * **Message Translator** of the Anti-Corruption Layer, SOAP side: business message → secured SOAP 1.1 request,
 * SOAP reply → business message. SOAP faults carrying a `cnamFault` become [CnamBusinessFault]; anything the
 * layer cannot understand becomes [CnamProtocolException] (routed to the dead letter channel).
 */
class CnamSoapMessageTranslator(
    private val xml: CnamXmlCodec,
    private val envelopes: SoapEnvelopeCodec,
    private val signatures: XmlSignatureVerifier,
) {

    fun toSoapRequest(operation: CnamOperation, message: BusinessMessage, headers: Map<String, String> = emptyMap()) =
        CnamJaxbTranslator.toJaxb(message).let { root -> SoapRequest(operation, headers) { envelopes.envelope(root) } }

    fun fromSoapReply(reply: SoapReply): BusinessMessage {
        val soap = try {
            envelopes.parse(reply.body)
        } catch (e: UntranslatableMessageException) {
            throw CnamProtocolException("Réponse de la CNAM illisible (HTTP ${reply.status}) : ${e.message}", e)
        }
        soap.fault?.let { throw translateFault(it, reply) }
        val payload = soap.payload!!
        val expected = MessageType.responseOf(reply.operation).xmlElement
        if (payload.localName != expected) {
            throw CnamProtocolException("Réponse inattendue de la CNAM : élément ${payload.localName} au lieu de $expected.")
        }
        return try {
            fromPayload(payload)
        } catch (e: UntranslatableMessageException) {
            throw CnamProtocolException("Réponse de la CNAM non conforme au contrat : ${e.message}", e)
        }
    }

    /** Translates an element of `cnam.xsd` (request or response); certified care sheets keep their signed XML. */
    fun fromPayload(payload: Element): BusinessMessage {
        val root = xml.fromNode(payload)
        if (root !is EmettreFeuilleDeSoinsResponse) return CnamJaxbTranslator.fromJaxb(root)
        val certified = XmlSupport.childElements(payload).first()
        val signed = XmlSupport.childElements(certified)
            .any { it.localName == "Signature" && it.namespaceURI == XMLSignature.XMLNS }
        return CnamJaxbTranslator.fromJaxb(
            root,
            signedDocument = if (signed) XmlSupport.serialize(payload) else null,
            signatureVerified = signed && signatures.verify(certified),
        )
    }

    /** Reads a `cnamFault` detail element, or null when the element is something else. */
    fun cnamFault(detail: Element?): CnamFault? {
        if (detail == null || detail.localName != "cnamFault" || detail.namespaceURI != CnamXmlCodec.NAMESPACE) return null
        return try {
            xml.fromNode(detail) as? CnamFault
        } catch (e: UntranslatableMessageException) {
            null
        }
    }

    private fun translateFault(fault: SoapFault, reply: SoapReply): RuntimeException {
        val business = cnamFault(fault.detail)
        val code = business?.codeErreur?.value()?.let { CnamErrorCode.of(it) }
        return if (business != null && code != null) {
            CnamBusinessFault(code, business.message ?: fault.reason)
        } else {
            CnamProtocolException("Faute SOAP technique de la CNAM (HTTP ${reply.status}, ${fault.code}) : ${fault.reason}")
        }
    }
}
