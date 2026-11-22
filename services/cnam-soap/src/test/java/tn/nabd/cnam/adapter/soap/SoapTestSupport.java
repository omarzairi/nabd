package tn.nabd.cnam.adapter.soap;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayInputStream;
import java.nio.file.Path;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.Base64;
import java.util.Map;
import java.util.function.Consumer;
import javax.xml.crypto.dsig.XMLSignature;
import javax.xml.crypto.dsig.XMLSignatureFactory;
import javax.xml.crypto.dsig.dom.DOMValidateContext;
import javax.xml.transform.Source;
import javax.xml.transform.TransformerFactory;
import javax.xml.transform.dom.DOMResult;
import javax.xml.transform.stream.StreamSource;
import org.springframework.context.ApplicationContext;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.ws.WebServiceMessage;
import org.springframework.ws.WebServiceMessageFactory;
import org.springframework.ws.context.DefaultMessageContext;
import org.springframework.ws.context.MessageContext;
import org.springframework.ws.soap.SoapMessage;
import org.springframework.ws.soap.security.wss4j2.Wss4jSecurityInterceptor;
import org.springframework.ws.soap.server.SoapMessageDispatcher;
import org.springframework.ws.test.server.MockWebServiceClient;
import org.springframework.ws.test.server.RequestCreator;
import org.springframework.ws.test.server.RequestCreators;
import org.springframework.ws.test.server.ResponseMatcher;
import org.springframework.xml.transform.StringSource;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;

/** SOAP test helpers: clients for both protocols, WS-Security-secured requests, contract files, XMLDSig check. */
final class SoapTestSupport {

    static final String CNAM = "http://nabd.tn/cnam/v1";
    static final Map<String, String> NS = Map.of("c", CNAM);
    static final String HUB = "svc-hub";
    static final String HUB_PASSWORD = "hub-test-secret";
    static final String GATEWAY = "svc-gateway";
    static final String GATEWAY_PASSWORD = "gateway-test-secret";
    static final Path CONTRACTS = Path.of("..", "..", "contracts", "wsdl");
    static final Resource XSD = new FileSystemResource(CONTRACTS.resolve("cnam.xsd"));

    private SoapTestSupport() {
    }

    /** A MockWebServiceClient on the application's endpoints for the given message factory bean. */
    static MockWebServiceClient client(ApplicationContext context, String messageFactory) {
        SoapMessageDispatcher dispatcher = new SoapMessageDispatcher();
        dispatcher.setApplicationContext(context);
        return MockWebServiceClient.createClient(dispatcher,
                context.getBean(messageFactory, WebServiceMessageFactory.class));
    }

    static Source exemple(String fichier) {
        return new StreamSource(CONTRACTS.resolve("examples").resolve(fichier).toFile());
    }

    static Source xml(String xml) {
        return new StringSource(xml);
    }

    /** Payload with a WS-Security header (Timestamp + UsernameToken PasswordDigest of svc-hub), like the hub sends. */
    static RequestCreator securise(Source payload) {
        return securise(payload, HUB, HUB_PASSWORD, "PasswordDigest", "Timestamp UsernameToken");
    }

    static RequestCreator securise(Source payload, String user, String password, String passwordType, String actions) {
        return messageFactory -> {
            WebServiceMessage message = RequestCreators.withPayload(payload).createRequest(messageFactory);
            Wss4jSecurityInterceptor client = new Wss4jSecurityInterceptor();
            client.setSecurementActions(actions);
            client.setSecurementUsername(user);
            client.setSecurementPassword(password);
            client.setSecurementPasswordType(passwordType);
            client.setSecurementUsernameTokenNonce(true);
            client.setSecurementUsernameTokenCreated(true);
            try {
                client.afterPropertiesSet();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
            MessageContext context = new DefaultMessageContext(message, messageFactory);
            client.handleRequest(context);
            return context.getRequest();
        };
    }

    /** The response payload is valid against the contract schema contracts/wsdl/cnam.xsd. */
    static ResponseMatcher conformeAuContrat() {
        try {
            return org.springframework.ws.test.server.ResponseMatchers.validPayload(XSD);
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Asserts on the whole SOAP response message. */
    static ResponseMatcher reponse(Consumer<SoapMessage> assertions) {
        return (request, response) -> assertions.accept((SoapMessage) response);
    }

    /** Copies the response payload into a standalone DOM document. */
    static Document payload(WebServiceMessage response) {
        try {
            DOMResult result = new DOMResult();
            TransformerFactory.newInstance().newTransformer().transform(response.getPayloadSource(), result);
            Node node = result.getNode();
            return node instanceof Document document ? document : node.getOwnerDocument();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** Verifies the enveloped XMLDSig of a certified sheet with the certificate published in its ds:KeyInfo. */
    static boolean signatureValide(Element feuilleCertifiee) {
        try {
            feuilleCertifiee.setIdAttributeNS(null, "Id", true);
            Element signature = (Element) feuilleCertifiee.getElementsByTagNameNS(XMLSignature.XMLNS, "Signature").item(0);
            assertThat(signature).as("ds:Signature").isNotNull();
            assertThat(signature).isSameAs(lastElementChild(feuilleCertifiee));
            String base64 = feuilleCertifiee.getElementsByTagNameNS(XMLSignature.XMLNS, "X509Certificate").item(0)
                    .getTextContent().replaceAll("\\s", "");
            X509Certificate certificat = (X509Certificate) CertificateFactory.getInstance("X.509")
                    .generateCertificate(new ByteArrayInputStream(Base64.getDecoder().decode(base64)));
            DOMValidateContext contexte = new DOMValidateContext(certificat.getPublicKey(), signature);
            XMLSignatureFactory fabrique = XMLSignatureFactory.getInstance("DOM");
            return fabrique.unmarshalXMLSignature(contexte).validate(contexte);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** The X.509 certificate published in ds:KeyInfo/ds:X509Data of a signed certified sheet. */
    static X509Certificate certificatKeyInfo(Element feuilleCertifiee) {
        try {
            String base64 = feuilleCertifiee.getElementsByTagNameNS(XMLSignature.XMLNS, "X509Certificate").item(0)
                    .getTextContent().replaceAll("\\s", "");
            return (X509Certificate) CertificateFactory.getInstance("X.509")
                    .generateCertificate(new ByteArrayInputStream(Base64.getDecoder().decode(base64)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    static Element feuilleCertifiee(Document reponse) {
        return (Element) reponse.getElementsByTagNameNS(CNAM, "feuilleDeSoinsCertifiee").item(0);
    }

    static String texte(Document document, String element) {
        Node node = document.getElementsByTagNameNS(CNAM, element).item(0);
        return node == null ? null : node.getTextContent();
    }

    private static Element lastElementChild(Element parent) {
        Node node = parent.getLastChild();
        while (node != null && node.getNodeType() != Node.ELEMENT_NODE) {
            node = node.getPreviousSibling();
        }
        return (Element) node;
    }
}
