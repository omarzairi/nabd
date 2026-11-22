package tn.nabd.hub.adapters.outbound.soap

import org.w3c.dom.Element
import tn.nabd.hub.domain.UntranslatableMessageException
import java.security.MessageDigest
import java.security.SecureRandom
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.Base64

/** A parsed SOAP message: either a body payload or a fault. */
data class SoapMessage(val payload: Element?, val fault: SoapFault?)

data class SoapFault(val code: String, val reason: String, val detail: Element?)

/**
 * SOAP 1.1 envelope handling for the CNAM port (`CnamSoap11Binding`). Parsing also accepts SOAP 1.2 envelopes so
 * that the translation lab can read `application/soap+xml` payloads.
 */
class SoapEnvelopeCodec(private val xml: CnamXmlCodec, private val security: WsSecurityHeaderWriter? = null) {

    /** Builds a SOAP 1.1 envelope around a JAXB root, with the WS-Security header when configured. */
    fun envelope(root: Any, secured: Boolean = true): String {
        val document = XmlSupport.documentBuilderFactory.newDocumentBuilder().newDocument()
        val envelope = document.createElementNS(SOAP_11, "soapenv:Envelope")
        document.appendChild(envelope)
        if (secured && security != null) {
            val header = document.createElementNS(SOAP_11, "soapenv:Header")
            envelope.appendChild(header)
            security.write(header)
        }
        val body = document.createElementNS(SOAP_11, "soapenv:Body")
        envelope.appendChild(body)
        xml.marshal(root, body)
        return XmlSupport.serialize(envelope)
    }

    /** Wraps an already serialised element of `cnam.xsd` in a bare SOAP 1.1 envelope (no security header). */
    fun wrap(payloadXml: String): String =
        """<soapenv:Envelope xmlns:soapenv="$SOAP_11"><soapenv:Body>$payloadXml</soapenv:Body></soapenv:Envelope>"""

    /** Wraps a CNAM fault detail in a SOAP 1.1 fault envelope, as `cnam-soap` does. */
    fun faultEnvelope(reason: String, detailXml: String): String =
        """<soapenv:Envelope xmlns:soapenv="$SOAP_11"><soapenv:Body><soapenv:Fault><faultcode>soapenv:Client</faultcode>""" +
            """<faultstring xml:lang="fr">${escape(reason)}</faultstring><detail>$detailXml</detail></soapenv:Fault></soapenv:Body></soapenv:Envelope>"""

    fun parse(envelopeXml: String): SoapMessage {
        val envelope = XmlSupport.parse(envelopeXml).documentElement
        val namespace = envelope.namespaceURI
        if (envelope.localName != "Envelope" || namespace !in setOf(SOAP_11, SOAP_12)) {
            throw UntranslatableMessageException("Enveloppe SOAP attendue (élément racine : ${envelope.nodeName}).")
        }
        val body = XmlSupport.childElements(envelope).firstOrNull { it.localName == "Body" && it.namespaceURI == namespace }
            ?: throw UntranslatableMessageException("Enveloppe SOAP sans élément Body.")
        val content = XmlSupport.childElements(body).firstOrNull()
            ?: throw UntranslatableMessageException("Corps SOAP vide.")
        if (content.localName != "Fault" || content.namespaceURI != namespace) return SoapMessage(content, null)
        val parts = XmlSupport.childElements(content).associateBy { it.localName }
        return SoapMessage(
            payload = null,
            fault = if (namespace == SOAP_11) {
                SoapFault(
                    code = parts["faultcode"]?.textContent?.trim().orEmpty(),
                    reason = parts["faultstring"]?.textContent?.trim().orEmpty(),
                    detail = parts["detail"]?.let { XmlSupport.childElements(it).firstOrNull() },
                )
            } else {
                SoapFault(
                    code = parts["Code"]?.textContent?.trim().orEmpty(),
                    reason = parts["Reason"]?.textContent?.trim().orEmpty(),
                    detail = parts["Detail"]?.let { XmlSupport.childElements(it).firstOrNull() },
                )
            },
        )
    }

    private fun escape(text: String) = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    companion object {
        const val SOAP_11 = "http://schemas.xmlsoap.org/soap/envelope/"
        const val SOAP_12 = "http://www.w3.org/2003/05/soap-envelope"
    }
}

/**
 * WS-Security header required by `cnam-soap`: `UsernameToken` with **PasswordDigest**
 * (Base64(SHA-1(nonce + created + password)), OASIS UsernameToken Profile 1.0) and a `Timestamp`.
 * The password itself never leaves the process and is never logged.
 */
class WsSecurityHeaderWriter(
    private val username: String,
    private val password: String,
    private val clock: Clock = Clock.systemUTC(),
    private val timeToLive: Duration = Duration.ofMinutes(5),
    private val random: SecureRandom = SecureRandom(),
) {

    fun write(header: Element) {
        val document = header.ownerDocument
        val now = clock.instant().truncatedTo(ChronoUnit.MILLIS)
        val created = format(now)
        val nonce = ByteArray(16).also(random::nextBytes)

        val security = document.createElementNS(WSSE, "wsse:Security")
        security.setAttributeNS(SoapEnvelopeCodec.SOAP_11, "soapenv:mustUnderstand", "1")
        security.setAttributeNS(XMLNS, "xmlns:wsu", WSU)
        header.appendChild(security)

        val timestamp = document.createElementNS(WSU, "wsu:Timestamp")
        timestamp.setAttributeNS(WSU, "wsu:Id", "TS-1")
        timestamp.appendChild(document.createElementNS(WSU, "wsu:Created").apply { textContent = created })
        timestamp.appendChild(document.createElementNS(WSU, "wsu:Expires").apply { textContent = format(now.plus(timeToLive)) })
        security.appendChild(timestamp)

        val token = document.createElementNS(WSSE, "wsse:UsernameToken")
        token.setAttributeNS(WSU, "wsu:Id", "UT-1")
        token.appendChild(document.createElementNS(WSSE, "wsse:Username").apply { textContent = username })
        token.appendChild(
            document.createElementNS(WSSE, "wsse:Password").apply {
                setAttribute("Type", PASSWORD_DIGEST)
                textContent = passwordDigest(nonce, created, password)
            },
        )
        token.appendChild(
            document.createElementNS(WSSE, "wsse:Nonce").apply {
                setAttribute("EncodingType", BASE64_BINARY)
                textContent = Base64.getEncoder().encodeToString(nonce)
            },
        )
        token.appendChild(document.createElementNS(WSU, "wsu:Created").apply { textContent = created })
        security.appendChild(token)
    }

    private fun format(instant: Instant): String = XmlDates.printDateTime(instant)

    companion object {
        const val WSSE = "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd"
        const val WSU = "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd"
        const val PASSWORD_DIGEST =
            "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest"
        const val BASE64_BINARY =
            "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary"
        private const val XMLNS = "http://www.w3.org/2000/xmlns/"

        /** Password_Digest = Base64(SHA-1(nonce + created + password)). */
        fun passwordDigest(nonce: ByteArray, created: String, password: String): String {
            val sha1 = MessageDigest.getInstance("SHA-1")
            sha1.update(nonce)
            sha1.update(created.toByteArray(Charsets.UTF_8))
            sha1.update(password.toByteArray(Charsets.UTF_8))
            return Base64.getEncoder().encodeToString(sha1.digest())
        }
    }
}
