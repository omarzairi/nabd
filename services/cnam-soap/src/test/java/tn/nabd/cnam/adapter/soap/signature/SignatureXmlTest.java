package tn.nabd.cnam.adapter.soap.signature;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayInputStream;
import java.io.StringReader;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.util.Base64;
import javax.xml.crypto.dsig.XMLSignature;
import javax.xml.crypto.dsig.XMLSignatureFactory;
import javax.xml.crypto.dsig.dom.DOMValidateContext;
import javax.xml.parsers.DocumentBuilderFactory;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.xml.sax.InputSource;

class SignatureXmlTest {

    private static final CleDeSignature CLE = CleDeSignatureFactory.demonstration("cnam-nabd-demo", Clock.systemUTC());

    private static Document document() throws Exception {
        DocumentBuilderFactory fabrique = DocumentBuilderFactory.newInstance();
        fabrique.setNamespaceAware(true);
        return fabrique.newDocumentBuilder().parse(new InputSource(new StringReader("""
                <r xmlns="http://nabd.tn/cnam/v1"><feuilleDeSoinsCertifiee Id="BS-2026-000101">\
                <numeroBS>BS-2026-000101</numeroBS><partCNAM>45000</partCNAM></feuilleDeSoinsCertifiee></r>""")));
    }

    private static boolean verifier(Element signe) throws Exception {
        signe.setIdAttributeNS(null, "Id", true);
        Element signature = (Element) signe.getElementsByTagNameNS(XMLSignature.XMLNS, "Signature").item(0);
        String base64 = signe.getElementsByTagNameNS(XMLSignature.XMLNS, "X509Certificate").item(0).getTextContent();
        X509Certificate certificat = (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(
                new ByteArrayInputStream(Base64.getMimeDecoder().decode(base64)));
        DOMValidateContext contexte = new DOMValidateContext(certificat.getPublicKey(), signature);
        return XMLSignatureFactory.getInstance("DOM").unmarshalXMLSignature(contexte).validate(contexte);
    }

    @Test
    void signature_enveloppee_RSA_SHA256_verifiable_avec_le_certificat_de_KeyInfo() throws Exception {
        Document document = document();
        Element feuille = (Element) document.getDocumentElement().getFirstChild();
        new SignatureXml(CLE).signer(feuille);

        Element signature = (Element) feuille.getLastChild();
        assertThat(signature.getLocalName()).isEqualTo("Signature");
        assertThat(signature.getPrefix()).isEqualTo("ds");
        assertThat(signature.getElementsByTagNameNS(XMLSignature.XMLNS, "SignatureMethod").item(0).getAttributes()
                .getNamedItem("Algorithm").getNodeValue()).isEqualTo("http://www.w3.org/2001/04/xmldsig-more#rsa-sha256");
        assertThat(signature.getElementsByTagNameNS(XMLSignature.XMLNS, "Reference").item(0).getAttributes()
                .getNamedItem("URI").getNodeValue()).isEqualTo("#BS-2026-000101");
        assertThat(signature.getElementsByTagNameNS(XMLSignature.XMLNS, "KeyName").item(0).getTextContent())
                .isEqualTo("cnam-nabd-demo");
        assertThat(verifier(feuille)).isTrue();

        feuille.getElementsByTagNameNS("http://nabd.tn/cnam/v1", "partCNAM").item(0).setTextContent("1");
        assertThat(verifier(feuille)).isFalse();
    }

    @Test
    void certificat_de_demonstration_auto_signe_RSA_3072() {
        assertThat(CLE.certificat().getSubjectX500Principal()).isEqualTo(CLE.certificat().getIssuerX500Principal());
        assertThat(CLE.certificat().getSubjectX500Principal().getName()).contains("CNAM Nabd demo signing");
        assertThat(((java.security.interfaces.RSAPublicKey) CLE.certificat().getPublicKey()).getModulus().bitLength())
                .isEqualTo(3072);
        assertThat(CLE.toString()).doesNotContain("PrivateKey");
    }

    @Test
    void cle_chargee_depuis_un_keystore_PKCS12(@TempDir Path dossier) throws Exception {
        KeyStore store = KeyStore.getInstance("PKCS12");
        store.load(null, null);
        char[] motDePasse = "changeit".toCharArray();
        store.setKeyEntry("cnam", CLE.clePrivee(), motDePasse, new java.security.cert.Certificate[] {CLE.certificat()});
        Path fichier = dossier.resolve("cnam.p12");
        try (var out = Files.newOutputStream(fichier)) {
            store.store(out, motDePasse);
        }
        CleDeSignature chargee = CleDeSignatureFactory.depuisKeystore(fichier, motDePasse, "cnam");
        assertThat(chargee.certificat()).isEqualTo(CLE.certificat());
        assertThatThrownBy(() -> CleDeSignatureFactory.depuisKeystore(fichier, motDePasse, "absent"))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void element_sans_Id_refuse() throws Exception {
        Element sansId = document().createElementNS("http://nabd.tn/cnam/v1", "x");
        assertThatThrownBy(() -> new SignatureXml(CLE).signer(sansId)).isInstanceOf(IllegalArgumentException.class);
    }
}
