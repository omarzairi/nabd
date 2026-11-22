package tn.nabd.hub.adapters.outbound.soap

import org.slf4j.LoggerFactory
import org.w3c.dom.Element
import java.nio.file.Files
import java.nio.file.Path
import java.security.Key
import java.security.PublicKey
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import javax.xml.crypto.AlgorithmMethod
import javax.xml.crypto.KeySelector
import javax.xml.crypto.KeySelectorException
import javax.xml.crypto.KeySelectorResult
import javax.xml.crypto.XMLCryptoContext
import javax.xml.crypto.dsig.XMLSignature
import javax.xml.crypto.dsig.XMLSignatureFactory
import javax.xml.crypto.dsig.dom.DOMValidateContext
import javax.xml.crypto.dsig.keyinfo.KeyInfo
import javax.xml.crypto.dsig.keyinfo.KeyValue
import javax.xml.crypto.dsig.keyinfo.X509Data

/**
 * Verifies the enveloped XMLDSig signature the CNAM puts on a certified care sheet.
 *
 * - With a trusted certificate (`CNAM_SIGNING_CERT_PATH`), the signature must verify with **that** key.
 * - Without one, the key embedded in `ds:KeyInfo` is used: integrity is checked, the signer's identity is not
 *   (documented limitation of the demonstration setup, where the certificate is generated at build time).
 */
class XmlSignatureVerifier(private val trustedKey: PublicKey? = null) {

    private val log = LoggerFactory.getLogger(javaClass)

    /** @param signedElement the `feuilleDeSoinsCertifiee` element (carries the `Id` attribute and `ds:Signature`). */
    fun verify(signedElement: Element): Boolean {
        val signatureNode = XmlSupport.childElements(signedElement)
            .firstOrNull { it.localName == "Signature" && it.namespaceURI == XMLSignature.XMLNS }
            ?: return false
        return try {
            val context = DOMValidateContext(selector(), signatureNode)
            if (signedElement.hasAttribute("Id")) context.setIdAttributeNS(signedElement, null, "Id")
            XMLSignatureFactory.getInstance("DOM").unmarshalXMLSignature(context).validate(context)
        } catch (e: Exception) {
            log.warn("Signature XMLDSig de la feuille de soins non vérifiable : {}", e.javaClass.simpleName)
            false
        }
    }

    private fun selector(): KeySelector =
        trustedKey?.let { KeySelector.singletonKeySelector(it) } ?: EmbeddedKeySelector

    private object EmbeddedKeySelector : KeySelector() {
        override fun select(
            keyInfo: KeyInfo?,
            purpose: Purpose,
            method: AlgorithmMethod,
            context: XMLCryptoContext,
        ): KeySelectorResult {
            val key = keyInfo?.content.orEmpty().firstNotNullOfOrNull { info ->
                when (info) {
                    is X509Data -> info.content.filterIsInstance<X509Certificate>().firstOrNull()?.publicKey
                    is KeyValue -> info.publicKey
                    else -> null
                }
            } ?: throw KeySelectorException("Aucune clé publique dans ds:KeyInfo.")
            return KeySelectorResult { key as Key }
        }
    }

    companion object {
        /** Loads the trusted CNAM signing certificate (PEM or DER), or returns a verifier without trust anchor. */
        fun fromCertificateFile(path: String?): XmlSignatureVerifier {
            if (path.isNullOrBlank() || !Files.isReadable(Path.of(path))) return XmlSignatureVerifier()
            val certificate = Files.newInputStream(Path.of(path)).use {
                CertificateFactory.getInstance("X.509").generateCertificate(it)
            }
            return XmlSignatureVerifier(certificate.publicKey)
        }
    }
}
