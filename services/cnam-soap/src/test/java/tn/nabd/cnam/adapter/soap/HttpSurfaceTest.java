package tn.nabd.cnam.adapter.soap;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import javax.xml.transform.dom.DOMResult;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.ws.WebServiceMessageFactory;
import org.springframework.ws.client.core.WebServiceTemplate;
import org.springframework.ws.client.support.interceptor.ClientInterceptor;
import org.springframework.ws.soap.client.SoapFaultClientException;
import org.springframework.ws.soap.security.wss4j2.Wss4jSecurityInterceptor;
import org.w3c.dom.Document;
import tn.nabd.cnam.InfrastructureDeTest;

/** The service over real HTTP (embedded Tomcat): SOAP 1.1 / 1.2 URLs, contract documents, probes, correlation id. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
@Import(InfrastructureDeTest.class)
class HttpSurfaceTest {

    private static final String DROITS = """
            <verifierDroitsCNAM xmlns="http://nabd.tn/cnam/v1"><identifiantUnique>%s</identifiantUnique>
              <qualite>ASSURE_SOCIAL</qualite><rang>0</rang><dateSoins>2026-11-17</dateSoins>
              <codeConventionnel>CNV-ETB-0001</codeConventionnel><typePrestation>CONSULTATION</typePrestation>
            </verifierDroitsCNAM>""";

    @LocalServerPort
    int port;
    @Autowired
    ApplicationContext context;

    private final HttpClient http = HttpClient.newHttpClient();

    private String url(String path) {
        return "http://localhost:" + port + path;
    }

    private WebServiceTemplate template(String messageFactory, String path) throws Exception {
        WebServiceTemplate template = new WebServiceTemplate(context.getBean(messageFactory, WebServiceMessageFactory.class));
        template.setDefaultUri(url(path));
        Wss4jSecurityInterceptor securite = new Wss4jSecurityInterceptor();
        securite.setSecurementActions("Timestamp UsernameToken");
        securite.setSecurementUsername(SoapTestSupport.HUB);
        securite.setSecurementPassword(SoapTestSupport.HUB_PASSWORD);
        securite.setSecurementPasswordType("PasswordDigest");
        securite.setSecurementUsernameTokenNonce(true);
        securite.setSecurementUsernameTokenCreated(true);
        securite.setValidateResponse(false);
        securite.afterPropertiesSet();
        template.setInterceptors(new ClientInterceptor[] {securite});
        return template;
    }

    private static Document document(DOMResult result) {
        return result.getNode() instanceof Document document ? document : result.getNode().getOwnerDocument();
    }

    @Test
    void le_WSDL_et_le_schema_publies_sont_ceux_du_contrat_octet_pour_octet() throws Exception {
        HttpResponse<byte[]> wsdl = http.send(HttpRequest.newBuilder(URI.create(url("/ws/cnam.wsdl"))).build(),
                HttpResponse.BodyHandlers.ofByteArray());
        assertThat(wsdl.statusCode()).isEqualTo(200);
        assertThat(wsdl.headers().firstValue("Content-Type")).hasValueSatisfying(type -> assertThat(type).contains("xml"));
        assertThat(wsdl.body()).isEqualTo(Files.readAllBytes(SoapTestSupport.CONTRACTS.resolve("cnam.wsdl")));

        HttpResponse<byte[]> xsd = http.send(HttpRequest.newBuilder(URI.create(url("/ws/cnam.xsd"))).build(),
                HttpResponse.BodyHandlers.ofByteArray());
        assertThat(xsd.statusCode()).isEqualTo(200);
        assertThat(xsd.body()).isEqualTo(Files.readAllBytes(SoapTestSupport.CONTRACTS.resolve("cnam.xsd")));
    }

    @Test
    void soap11_sur_ws_cnam_et_soap12_sur_ws_cnam_soap12() throws Exception {
        DOMResult soap11 = new DOMResult();
        template(WebServiceConfig.SOAP11_FACTORY, "/ws/cnam")
                .sendSourceAndReceiveToResult(SoapTestSupport.xml(DROITS.formatted("1987654301")), soap11);
        assertThat(SoapTestSupport.texte(document(soap11), "filiere")).isEqualTo("PUBLIQUE");

        DOMResult soap12 = new DOMResult();
        template(WebServiceConfig.SOAP12_FACTORY, "/ws/cnam/soap12")
                .sendSourceAndReceiveToResult(SoapTestSupport.xml(DROITS.formatted("1987654306")), soap12);
        assertThat(SoapTestSupport.texte(document(soap12), "droitsOuverts")).isEqualTo("false");
    }

    @Test
    void faute_metier_transmise_en_http() throws Exception {
        assertThatThrownBy(() -> template(WebServiceConfig.SOAP11_FACTORY, "/ws/cnam")
                .sendSourceAndReceiveToResult(SoapTestSupport.xml(DROITS.formatted("0000000000")), new DOMResult()))
                .isInstanceOfSatisfying(SoapFaultClientException.class, fault -> {
                    assertThat(fault.getFaultCode().getLocalPart()).isEqualTo("Client");
                    assertThat(fault.getSoapFault().getFaultDetail().getDetailEntries().next().getName().getLocalPart())
                            .isEqualTo("cnamFault");
                });
    }

    @Test
    void feuille_certifiee_signature_valide_apres_transport_http() throws Exception {
        String feuille = """
                <emettreFeuilleDeSoins xmlns="http://nabd.tn/cnam/v1"><feuilleDeSoins>
                  <referenceEmetteur>HTTP-SIGNATURE-1</referenceEmetteur><identifiantUnique>1987654303</identifiantUnique>
                  <beneficiaire><qualite>ASSURE_SOCIAL</qualite><rang>0</rang></beneficiaire>
                  <codeConventionnelPrestataire>CNV-MED-0003</codeConventionnelPrestataire>
                  <modePaiement>TIERS_PAYANT</modePaiement>
                  <dateSoins>2026-11-17</dateSoins><dateDepot>2026-11-17</dateDepot><urgence>false</urgence>
                  <numeroDecisionAPCI>APCI-2025-0003</numeroDecisionAPCI>
                  <actes><acte><codeActe>C</codeActe><typePrestation>CONSULTATION</typePrestation><lettreCle>C</lettreCle>
                    <coefficient>1</coefficient><montantHonoraires>30000</montantHonoraires><lieAPCI>true</lieAPCI></acte></actes>
                </feuilleDeSoins></emettreFeuilleDeSoins>""";
        DOMResult result = new DOMResult();
        template(WebServiceConfig.SOAP11_FACTORY, "/ws/cnam").sendSourceAndReceiveToResult(SoapTestSupport.xml(feuille), result);
        Document reponse = document(result);
        assertThat(SoapTestSupport.texte(reponse, "partCNAM")).isEqualTo("30000");
        assertThat(SoapTestSupport.texte(reponse, "horsPlafond")).isEqualTo("true");
        assertThat(SoapTestSupport.signatureValide(SoapTestSupport.feuilleCertifiee(reponse))).isTrue();
        assertThat(SoapTestSupport.certificatKeyInfo(SoapTestSupport.feuilleCertifiee(reponse)))
                .isEqualTo(context.getBean(tn.nabd.cnam.adapter.soap.signature.CleDeSignature.class).certificat());
    }

    @Test
    void enveloppe_PasswordText_de_la_passerelle_acceptee_en_http() throws Exception {
        byte[] octets = new byte[16];
        new SecureRandom().nextBytes(octets);
        String maintenant = Instant.now().truncatedTo(ChronoUnit.SECONDS).toString();
        String expire = Instant.now().plusSeconds(300).truncatedTo(ChronoUnit.SECONDS).toString();
        String enveloppe = """
                <soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd" xmlns:wsu="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">
                  <soapenv:Header><wsse:Security soapenv:mustUnderstand="1">
                    <wsu:Timestamp wsu:Id="TS-1"><wsu:Created>%1$s</wsu:Created><wsu:Expires>%2$s</wsu:Expires></wsu:Timestamp>
                    <wsse:UsernameToken wsu:Id="UT-1"><wsse:Username>svc-gateway</wsse:Username>
                      <wsse:Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordText">%3$s</wsse:Password>
                      <wsse:Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">%4$s</wsse:Nonce>
                      <wsu:Created>%1$s</wsu:Created></wsse:UsernameToken>
                  </wsse:Security></soapenv:Header>
                  <soapenv:Body>%5$s</soapenv:Body>
                </soapenv:Envelope>""".formatted(maintenant, expire, SoapTestSupport.GATEWAY_PASSWORD,
                Base64.getEncoder().encodeToString(octets), DROITS.formatted("1987654302"));
        HttpResponse<String> reponse = http.send(HttpRequest.newBuilder(URI.create(url("/ws/cnam")))
                        .header("Content-Type", "text/xml; charset=utf-8")
                        .header("SOAPAction", "\"http://nabd.tn/cnam/v1/verifierDroitsCNAM\"")
                        .header("X-Correlation-Id", "corr-edge-1")
                        .POST(HttpRequest.BodyPublishers.ofString(enveloppe)).build(),
                HttpResponse.BodyHandlers.ofString());
        assertThat(reponse.statusCode()).isEqualTo(200);
        assertThat(reponse.body()).contains("PRIVEE").contains("270000");
        assertThat(reponse.headers().firstValue("X-Correlation-Id")).contains("corr-edge-1");
    }

    @Test
    void enveloppe_avec_DOCTYPE_rejetee_sans_resolution_d_entite_externe(
            @org.junit.jupiter.api.io.TempDir java.nio.file.Path dossier) throws Exception {
        // The secret is a well-formed identifiantUnique absent from the register: were the entity expanded, the request
        // would pass WS-Security and the XSD and the ASSURE_INCONNU fault would quote it back.
        String secret = "XXE0000042";
        java.nio.file.Path fichier = Files.writeString(dossier.resolve("secret.txt"), secret);

        // Positive control: same authenticated request with the value inline reaches the endpoint and is echoed.
        HttpResponse<String> controle = envoyer(enveloppeAuthentifiee("", secret));
        assertThat(controle.body()).contains("ASSURE_INCONNU").contains(secret);

        HttpResponse<String> attaque = envoyer(enveloppeAuthentifiee(
                "<!DOCTYPE soapenv:Envelope [<!ENTITY xxe SYSTEM \"" + fichier.toUri() + "\">]>\n", "&xxe;"));
        assertThat(attaque.statusCode()).isNotEqualTo(200);
        assertThat(attaque.body()).doesNotContain(secret).doesNotContain("cnamFault");
    }

    /** svc-gateway PasswordText envelope (fresh Timestamp and Nonce) calling verifierDroitsCNAM for {@code id}. */
    private static String enveloppeAuthentifiee(String doctype, String id) {
        byte[] octets = new byte[16];
        new SecureRandom().nextBytes(octets);
        String maintenant = Instant.now().truncatedTo(ChronoUnit.SECONDS).toString();
        String expire = Instant.now().plusSeconds(300).truncatedTo(ChronoUnit.SECONDS).toString();
        return """
                <?xml version="1.0"?>
                %1$s<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd" xmlns:wsu="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">
                  <soapenv:Header><wsse:Security soapenv:mustUnderstand="1">
                    <wsu:Timestamp><wsu:Created>%2$s</wsu:Created><wsu:Expires>%3$s</wsu:Expires></wsu:Timestamp>
                    <wsse:UsernameToken><wsse:Username>svc-gateway</wsse:Username>
                      <wsse:Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordText">%4$s</wsse:Password>
                      <wsse:Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">%5$s</wsse:Nonce>
                      <wsu:Created>%2$s</wsu:Created></wsse:UsernameToken>
                  </wsse:Security></soapenv:Header>
                  <soapenv:Body>%6$s</soapenv:Body>
                </soapenv:Envelope>""".formatted(doctype, maintenant, expire, SoapTestSupport.GATEWAY_PASSWORD,
                Base64.getEncoder().encodeToString(octets), DROITS.formatted(id));
    }

    private HttpResponse<String> envoyer(String enveloppe) throws Exception {
        return http.send(HttpRequest.newBuilder(URI.create(url("/ws/cnam")))
                        .header("Content-Type", "text/xml; charset=utf-8")
                        .POST(HttpRequest.BodyPublishers.ofString(enveloppe)).build(),
                HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void sondes_de_sante_et_identifiant_de_correlation_genere() throws Exception {
        for (String sonde : new String[] {"/health/live", "/health/ready"}) {
            HttpResponse<String> reponse = http.send(HttpRequest.newBuilder(URI.create(url(sonde))).build(),
                    HttpResponse.BodyHandlers.ofString());
            assertThat(reponse.statusCode()).as(sonde).isEqualTo(200);
            assertThat(reponse.body()).as(sonde).contains("\"status\":\"UP\"");
            assertThat(reponse.headers().firstValue("X-Correlation-Id")).isPresent();
        }
        HttpResponse<String> injection = http.send(HttpRequest.newBuilder(URI.create(url("/health/live")))
                .header("X-Correlation-Id", "bad value <forged> \"x\"").build(), HttpResponse.BodyHandlers.ofString());
        assertThat(injection.headers().firstValue("X-Correlation-Id")).hasValueSatisfying(id ->
                assertThat(id).matches("[0-9a-f-]{36}"));
    }
}
