package tn.nabd.hub.adapters.outbound.soap

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.w3c.dom.Element
import tn.nabd.hub.Fixtures
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.util.Base64
import javax.xml.crypto.dsig.CanonicalizationMethod
import javax.xml.crypto.dsig.DigestMethod
import javax.xml.crypto.dsig.Transform
import javax.xml.crypto.dsig.XMLSignatureFactory
import javax.xml.crypto.dsig.dom.DOMSignContext
import javax.xml.crypto.dsig.spec.C14NMethodParameterSpec
import javax.xml.crypto.dsig.spec.TransformParameterSpec

/** WS-Security password digest and XMLDSig verification of certified care sheets. */
class SoapSecurityTest {

    @Test
    fun `password digest is Base64 of SHA-1 over nonce, created and password`() {
        // Reference value computed independently: SHA-1("nonce-0123456789" + "2026-11-17T09:15:00Z" + "secret").
        val nonce = "nonce-0123456789".toByteArray()
        val expected = Base64.getEncoder().encodeToString(
            java.security.MessageDigest.getInstance("SHA-1").digest("nonce-01234567892026-11-17T09:15:00Zsecret".toByteArray()),
        )

        assertThat(WsSecurityHeaderWriter.passwordDigest(nonce, "2026-11-17T09:15:00Z", "secret")).isEqualTo(expected)
        assertThat(WsSecurityHeaderWriter.passwordDigest(nonce, "2026-11-17T09:15:00Z", "other")).isNotEqualTo(expected)
    }

    @Test
    fun `each request gets a fresh nonce`() {
        val codec = SoapEnvelopeCodec(CnamXmlCodec(), WsSecurityHeaderWriter("svc-hub", "secret", Fixtures.CLOCK))
        val root = CnamJaxbTranslator.toJaxb(Fixtures.coverageRequest)
        val nonce = Regex("<wsse:Nonce[^>]*>([^<]+)</wsse:Nonce>")

        val first = nonce.find(codec.envelope(root))!!.groupValues[1]
        val second = nonce.find(codec.envelope(root))!!.groupValues[1]

        assertThat(first).isNotEqualTo(second)
    }

    private val keyPair: KeyPair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()

    /** Signs the example care sheet the way `cnam-soap` does: enveloped RSA-SHA256 signature with a KeyValue. */
    private fun signedCareSheet(): Element {
        val unsigned = Fixtures.wsdlExample("emettreFeuilleDeSoins-response.xml").replace(Regex("(?s)<ds:Signature.*</ds:Signature>"), "")
        val response = XmlSupport.parse(unsigned.replace(Regex("(?s)<!--.*?-->"), "")).documentElement
        val certified = XmlSupport.childElements(response).first()
        certified.setIdAttribute("Id", true)
        val factory = XMLSignatureFactory.getInstance("DOM")
        val reference = factory.newReference(
            "#BS-2026-000101",
            factory.newDigestMethod(DigestMethod.SHA256, null),
            listOf(
                factory.newTransform(Transform.ENVELOPED, null as TransformParameterSpec?),
                factory.newTransform(CanonicalizationMethod.EXCLUSIVE, null as TransformParameterSpec?),
            ),
            null, null,
        )
        val signedInfo = factory.newSignedInfo(
            factory.newCanonicalizationMethod(CanonicalizationMethod.EXCLUSIVE, null as C14NMethodParameterSpec?),
            factory.newSignatureMethod("http://www.w3.org/2001/04/xmldsig-more#rsa-sha256", null),
            listOf(reference),
        )
        val keyInfo = factory.keyInfoFactory.let { it.newKeyInfo(listOf(it.newKeyValue(keyPair.public))) }
        factory.newXMLSignature(signedInfo, keyInfo).sign(DOMSignContext(keyPair.private, certified))
        // Re-parse: the verifier works on the document as received over the wire.
        return XmlSupport.childElements(XmlSupport.parse(XmlSupport.serialize(response)).documentElement).first()
    }

    @Test
    fun `a genuine signature is verified, with the embedded key or the trusted key`() {
        assertThat(XmlSignatureVerifier().verify(signedCareSheet())).isTrue()
        assertThat(XmlSignatureVerifier(keyPair.public).verify(signedCareSheet())).isTrue()
    }

    @Test
    fun `a tampered document, a foreign signer or a missing signature is not verified`() {
        val tampered = signedCareSheet()
        tampered.getElementsByTagNameNS("*", "partCNAM").item(0).textContent = "75000"
        val foreign = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair().public
        val unsigned = XmlSupport.childElements(
            XmlSupport.parse(CnamXmlCodec().toXml(CnamJaxbTranslator.toJaxb(Fixtures.careSheet))).documentElement,
        ).first()

        assertThat(XmlSignatureVerifier().verify(tampered)).isFalse()
        assertThat(XmlSignatureVerifier(foreign).verify(signedCareSheet())).isFalse()
        assertThat(XmlSignatureVerifier().verify(unsigned)).isFalse()
    }

    @Test
    fun `SOAP 1_1 faults are parsed with their detail`() {
        val codec = SoapEnvelopeCodec(CnamXmlCodec())

        val fault = codec.parse(Fixtures.wsdlExample("fault-droits-fermes.soap11.xml")).fault!!

        assertThat(fault.code).isEqualTo("soapenv:Client")
        assertThat(fault.reason).isEqualTo("Droits fermés à la date des soins.")
        assertThat(fault.detail!!.localName).isEqualTo("cnamFault")
    }
}
