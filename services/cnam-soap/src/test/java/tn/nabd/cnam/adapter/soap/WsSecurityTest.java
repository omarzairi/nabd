package tn.nabd.cnam.adapter.soap;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.ws.test.server.ResponseMatchers.noFault;
import static org.springframework.ws.test.server.ResponseMatchers.xpath;
import static tn.nabd.cnam.adapter.soap.SoapTestSupport.GATEWAY;
import static tn.nabd.cnam.adapter.soap.SoapTestSupport.GATEWAY_PASSWORD;
import static tn.nabd.cnam.adapter.soap.SoapTestSupport.HUB;
import static tn.nabd.cnam.adapter.soap.SoapTestSupport.HUB_PASSWORD;
import static tn.nabd.cnam.adapter.soap.SoapTestSupport.NS;
import static tn.nabd.cnam.adapter.soap.SoapTestSupport.securise;
import static tn.nabd.cnam.adapter.soap.SoapTestSupport.xml;

import java.security.SecureRandom;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.ws.soap.SoapFault;
import org.springframework.ws.soap.soap12.Soap12Fault;
import org.springframework.ws.test.server.MockWebServiceClient;
import org.springframework.ws.test.server.RequestCreators;
import org.springframework.ws.test.server.ResponseMatcher;
import tn.nabd.cnam.InfrastructureDeTest;
import tn.nabd.cnam.adapter.soap.security.CnamWsSecurityInterceptor;

/**
 * Every operation requires a wsu:Timestamp and a wsse:UsernameToken; failures are wsse:FailedAuthentication faults.
 * PasswordDigest is accepted for both users, PasswordText only for svc-gateway (APISIX edge-translation route).
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE)
@ActiveProfiles("test")
@Import(InfrastructureDeTest.class)
class WsSecurityTest {

    private static final String DROITS_AHMED = """
            <cnam:verifierDroitsCNAM xmlns:cnam="http://nabd.tn/cnam/v1">
              <cnam:identifiantUnique>1987654301</cnam:identifiantUnique><cnam:qualite>ASSURE_SOCIAL</cnam:qualite>
              <cnam:rang>0</cnam:rang><cnam:dateSoins>2026-11-17</cnam:dateSoins>
              <cnam:codeConventionnel>CNV-ETB-0001</cnam:codeConventionnel><cnam:typePrestation>CONSULTATION</cnam:typePrestation>
            </cnam:verifierDroitsCNAM>""";

    @Autowired
    ApplicationContext context;

    MockWebServiceClient soap11;
    MockWebServiceClient soap12;

    @BeforeEach
    void clients() {
        soap11 = SoapTestSupport.client(context, WebServiceConfig.SOAP11_FACTORY);
        soap12 = SoapTestSupport.client(context, WebServiceConfig.SOAP12_FACTORY);
    }

    private static ResponseMatcher echecAuthentification() {
        return SoapTestSupport.reponse(message -> {
            SoapFault fault = message.getSoapBody().getFault();
            assertThat(fault).as("SOAP fault").isNotNull();
            if (fault instanceof Soap12Fault soap12) {
                assertThat(fault.getFaultCode().getLocalPart()).isEqualTo("Sender");
                assertThat(soap12.getFaultSubcodes()).toIterable().contains(CnamWsSecurityInterceptor.FAILED_AUTHENTICATION);
            } else {
                assertThat(fault.getFaultCode()).isEqualTo(CnamWsSecurityInterceptor.FAILED_AUTHENTICATION);
            }
            assertThat(fault.getFaultStringOrReason()).startsWith("Authentification WS-Security refusée");
            assertThat(fault.getFaultDetail()).isNull();
        });
    }

    /** The envelope built by the APISIX route /api/cnam-json/droits (platform/gateway/apisix.yaml). */
    private static String enveloppePasserelle(String user, String password, Instant created, String nonce) {
        String cree = created.truncatedTo(ChronoUnit.SECONDS).toString();
        String expire = created.plusSeconds(300).truncatedTo(ChronoUnit.SECONDS).toString();
        return """
                <soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd" xmlns:wsu="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd" xmlns:cnam="http://nabd.tn/cnam/v1">
                  <soapenv:Header>
                    <wsse:Security soapenv:mustUnderstand="1">
                      <wsu:Timestamp wsu:Id="TS-req1">
                        <wsu:Created>%2$s</wsu:Created>
                        <wsu:Expires>%3$s</wsu:Expires>
                      </wsu:Timestamp>
                      <wsse:UsernameToken wsu:Id="UT-req1">
                        <wsse:Username>%4$s</wsse:Username>
                        <wsse:Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordText">%5$s</wsse:Password>
                        <wsse:Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">%1$s</wsse:Nonce>
                        <wsu:Created>%2$s</wsu:Created>
                      </wsse:UsernameToken>
                    </wsse:Security>
                  </soapenv:Header>
                  <soapenv:Body>%6$s</soapenv:Body>
                </soapenv:Envelope>""".formatted(nonce, cree, expire, user, password, DROITS_AHMED);
    }

    private static String nonce() {
        byte[] octets = new byte[16];
        new SecureRandom().nextBytes(octets);
        return Base64.getEncoder().encodeToString(octets);
    }

    @Test
    void requete_sans_en_tete_WS_Security_rejetee_wsse_FailedAuthentication() {
        soap11.sendRequest(RequestCreators.withPayload(xml(DROITS_AHMED))).andExpect(echecAuthentification());
        soap12.sendRequest(RequestCreators.withPayload(xml(DROITS_AHMED))).andExpect(echecAuthentification());
    }

    @Test
    void timestamp_seul_sans_UsernameToken_rejete() {
        soap11.sendRequest(securise(xml(DROITS_AHMED), HUB, HUB_PASSWORD, "PasswordDigest", "Timestamp"))
                .andExpect(echecAuthentification());
    }

    @Test
    void UsernameToken_seul_sans_Timestamp_rejete() {
        soap11.sendRequest(securise(xml(DROITS_AHMED), HUB, HUB_PASSWORD, "PasswordDigest", "UsernameToken"))
                .andExpect(echecAuthentification());
    }

    @Test
    void mauvais_mot_de_passe_ou_utilisateur_inconnu_rejetes() {
        soap11.sendRequest(securise(xml(DROITS_AHMED), HUB, "mauvais", "PasswordDigest", "Timestamp UsernameToken"))
                .andExpect(echecAuthentification());
        soap11.sendRequest(securise(xml(DROITS_AHMED), "svc-inconnu", HUB_PASSWORD, "PasswordDigest",
                "Timestamp UsernameToken")).andExpect(echecAuthentification());
    }

    @Test
    void PasswordDigest_accepte_pour_les_deux_utilisateurs() {
        soap11.sendRequest(securise(xml(DROITS_AHMED))).andExpect(noFault());
        soap11.sendRequest(securise(xml(DROITS_AHMED), GATEWAY, GATEWAY_PASSWORD, "PasswordDigest",
                "Timestamp UsernameToken")).andExpect(noFault());
        soap12.sendRequest(securise(xml(DROITS_AHMED))).andExpect(noFault());
    }

    @Test
    void PasswordText_accepte_pour_svc_gateway_seulement() {
        soap11.sendRequest(securise(xml(DROITS_AHMED), GATEWAY, GATEWAY_PASSWORD, "PasswordText",
                "Timestamp UsernameToken")).andExpect(noFault());
        soap11.sendRequest(securise(xml(DROITS_AHMED), HUB, HUB_PASSWORD, "PasswordText", "Timestamp UsernameToken"))
                .andExpect(echecAuthentification());
    }

    @Test
    void enveloppe_de_la_route_de_traduction_APISIX_acceptee() {
        soap11.sendRequest(RequestCreators.withSoapEnvelope(xml(
                        enveloppePasserelle(GATEWAY, GATEWAY_PASSWORD, Instant.now(), nonce()))))
                .andExpect(noFault())
                .andExpect(xpath("//c:filiere", NS).evaluatesTo("PUBLIQUE"));
    }

    @Test
    void timestamp_expire_rejete() {
        soap11.sendRequest(RequestCreators.withSoapEnvelope(xml(
                        enveloppePasserelle(GATEWAY, GATEWAY_PASSWORD, Instant.now().minusSeconds(600), nonce()))))
                .andExpect(echecAuthentification());
    }

    @Test
    void nonce_rejoue_rejete() {
        String enveloppe = enveloppePasserelle(GATEWAY, GATEWAY_PASSWORD, Instant.now(), nonce());
        soap11.sendRequest(RequestCreators.withSoapEnvelope(xml(enveloppe))).andExpect(noFault());
        soap11.sendRequest(RequestCreators.withSoapEnvelope(xml(enveloppe))).andExpect(echecAuthentification());
    }

    @Test
    void PasswordText_sans_Nonce_rejete_car_rejouable() {
        String sansNonce = enveloppePasserelle(GATEWAY, GATEWAY_PASSWORD, Instant.now(), nonce())
                .replaceAll("<wsse:Nonce[^>]*>[^<]*</wsse:Nonce>", "");
        assertThat(sansNonce).doesNotContain("Nonce");
        soap11.sendRequest(RequestCreators.withSoapEnvelope(xml(sansNonce))).andExpect(echecAuthentification());
    }

    @Test
    void jeton_leurre_hors_de_wsse_Security_ne_donne_pas_les_droits_de_svc_hub() {
        String dossier = "<cnam:consulterDossierPatient xmlns:cnam=\"http://nabd.tn/cnam/v1\">"
                + "<cnam:identifiantUnique>1987654301</cnam:identifiantUnique></cnam:consulterDossierPatient>";
        String leurre = """
                <cnam:leurre><wsse:UsernameToken><wsse:Username>svc-hub</wsse:Username>
                  <wsse:Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest">x</wsse:Password>
                  <wsse:Nonce>%s</wsse:Nonce></wsse:UsernameToken></cnam:leurre>""".formatted(nonce());
        String enveloppe = enveloppePasserelle(GATEWAY, GATEWAY_PASSWORD, Instant.now(), nonce())
                .replace("<soapenv:Header>", "<soapenv:Header>" + leurre)
                .replace(DROITS_AHMED, dossier);
        soap11.sendRequest(RequestCreators.withSoapEnvelope(xml(enveloppe))).andExpect(echecAuthentification());
    }

    @Test
    void svc_gateway_limite_a_verifierDroitsCNAM() {
        String[] autres = {
                "<c:consulterDossierPatient xmlns:c=\"http://nabd.tn/cnam/v1\"><c:identifiantUnique>1987654301</c:identifiantUnique></c:consulterDossierPatient>",
                "<c:consulterHistorique xmlns:c=\"http://nabd.tn/cnam/v1\"><c:identifiantUnique>1987654301</c:identifiantUnique><c:dateDebut>2026-01-01</c:dateDebut><c:dateFin>2026-11-17</c:dateFin></c:consulterHistorique>"};
        for (String operation : autres) {
            soap11.sendRequest(securise(xml(operation), GATEWAY, GATEWAY_PASSWORD, "PasswordDigest",
                    "Timestamp UsernameToken")).andExpect(echecAuthentification());
            soap11.sendRequest(securise(xml(operation))).andExpect(noFault());
        }
        soap11.sendRequest(securise(xml(DROITS_AHMED), GATEWAY, GATEWAY_PASSWORD, "PasswordDigest",
                "Timestamp UsernameToken")).andExpect(noFault());
    }

    @Test
    void les_operations_metier_sont_toutes_protegees() {
        for (String operation : new String[] {
                "<c:consulterDossierPatient xmlns:c=\"http://nabd.tn/cnam/v1\"><c:identifiantUnique>1987654301</c:identifiantUnique></c:consulterDossierPatient>",
                "<c:consulterHistorique xmlns:c=\"http://nabd.tn/cnam/v1\"><c:identifiantUnique>1987654301</c:identifiantUnique><c:dateDebut>2026-01-01</c:dateDebut><c:dateFin>2026-11-17</c:dateFin></c:consulterHistorique>"}) {
            soap11.sendRequest(RequestCreators.withPayload(xml(operation))).andExpect(echecAuthentification());
        }
    }
}
