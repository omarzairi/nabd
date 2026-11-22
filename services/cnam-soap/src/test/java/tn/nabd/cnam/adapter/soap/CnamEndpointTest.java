package tn.nabd.cnam.adapter.soap;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.ws.test.server.ResponseMatchers.clientOrSenderFault;
import static org.springframework.ws.test.server.ResponseMatchers.noFault;
import static tn.nabd.cnam.adapter.soap.SoapTestSupport.conformeAuContrat;
import static org.springframework.ws.test.server.ResponseMatchers.xpath;
import static tn.nabd.cnam.adapter.soap.SoapTestSupport.NS;
import static tn.nabd.cnam.adapter.soap.SoapTestSupport.exemple;
import static tn.nabd.cnam.adapter.soap.SoapTestSupport.securise;
import static tn.nabd.cnam.adapter.soap.SoapTestSupport.xml;

import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.ws.soap.soap12.Soap12Fault;
import org.springframework.ws.test.server.MockWebServiceClient;
import org.w3c.dom.Document;
import tn.nabd.cnam.InfrastructureDeTest;

/**
 * The five operations through the real Spring-WS stack (WS-Security, XSD validation of requests and responses,
 * endpoint, fault resolver), with the shared seed patients. Sheet-issuing tests roll back.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE)
@ActiveProfiles("test")
@Import(InfrastructureDeTest.class)
class CnamEndpointTest {

    @Autowired
    ApplicationContext context;

    MockWebServiceClient soap11;
    MockWebServiceClient soap12;

    @BeforeEach
    void clients() {
        soap11 = SoapTestSupport.client(context, WebServiceConfig.SOAP11_FACTORY);
        soap12 = SoapTestSupport.client(context, WebServiceConfig.SOAP12_FACTORY);
    }

    static String verifierDroits(String identifiant, String codeConventionnel, String type) {
        return """
                <verifierDroitsCNAM xmlns="http://nabd.tn/cnam/v1">
                  <identifiantUnique>%s</identifiantUnique><qualite>ASSURE_SOCIAL</qualite><rang>0</rang>
                  <dateSoins>2026-11-17</dateSoins><codeConventionnel>%s</codeConventionnel>
                  <typePrestation>%s</typePrestation>
                </verifierDroitsCNAM>""".formatted(identifiant, codeConventionnel, type);
    }

    static String feuilleSalma(boolean urgence) {
        return """
                <emettreFeuilleDeSoins xmlns="http://nabd.tn/cnam/v1"><feuilleDeSoins>
                  <referenceEmetteur>0190a000-0000-7000-8005-000000000006</referenceEmetteur>
                  <identifiantUnique>1987654306</identifiantUnique>
                  <beneficiaire><qualite>ASSURE_SOCIAL</qualite><rang>0</rang></beneficiaire>
                  <codeConventionnelPrestataire>CNV-ETB-0001</codeConventionnelPrestataire>
                  <modePaiement>TIERS_PAYANT</modePaiement>
                  <dateSoins>2026-11-17</dateSoins><dateDepot>2026-11-17</dateDepot><urgence>%s</urgence>
                  <actes>
                    <acte><codeActe>TRANSPORT-AMB</codeActe><typePrestation>TRANSPORT_SANITAIRE</typePrestation>
                      <lettreCle>FORFAIT</lettreCle><coefficient>1</coefficient><montantHonoraires>60000</montantHonoraires></acte>
                    <acte><codeActe>CS-URG</codeActe><typePrestation>CONSULTATION</typePrestation>
                      <lettreCle>Cs</lettreCle><coefficient>1</coefficient><montantHonoraires>45000</montantHonoraires></acte>
                    <acte><codeActe>ECG</codeActe><typePrestation>ACTE_MEDICAL</typePrestation>
                      <lettreCle>KE</lettreCle><coefficient>10</coefficient><montantHonoraires>30000</montantHonoraires></acte>
                  </actes>
                </feuilleDeSoins></emettreFeuilleDeSoins>""".formatted(urgence);
    }

    @Nested
    class VerifierDroitsCnam {

        @Test
        void ahmed_droits_ouverts_filiere_PUBLIQUE_APCI_active() {
            soap11.sendRequest(securise(xml(verifierDroits("1987654301", "CNV-ETB-0001", "CONSULTATION"))))
                    .andExpect(noFault())
                    .andExpect(conformeAuContrat())
                    .andExpect(xpath("//c:droitsOuverts", NS).evaluatesTo("true"))
                    .andExpect(xpath("//c:filiere", NS).evaluatesTo("PUBLIQUE"))
                    .andExpect(xpath("//c:caisseAffiliation", NS).evaluatesTo("CNRPS"))
                    .andExpect(xpath("//c:carteSoins/c:couleur", NS).evaluatesTo("BLEUE"))
                    .andExpect(xpath("//c:apciActives/c:decisionAPCI/c:numeroDecision", NS).evaluatesTo("APCI-2025-0001"))
                    .andExpect(xpath("//c:apciActives/c:decisionAPCI/c:codeAPCI", NS).evaluatesTo(7))
                    .andExpect(xpath("//c:apciActives/c:decisionAPCI/c:statut", NS).evaluatesTo("ACCORDEE"))
                    .andExpect(xpath("//c:plafond", NS).doesNotExist())
                    .andExpect(xpath("//c:motifFermeture", NS).doesNotExist())
                    .andExpect(xpath("//c:tauxApplicable", NS).evaluatesTo(70))
                    .andExpect(xpath("//c:horsPlafond", NS).evaluatesTo("true"))
                    .andExpect(xpath("//c:dateVerification", NS).evaluatesTo("2026-11-17T09:15:02Z"));
        }

        @Test
        void fatma_exemple_du_contrat() {
            soap11.sendRequest(securise(exemple("verifierDroitsCNAM-request.xml")))
                    .andExpect(noFault())
                    .andExpect(conformeAuContrat())
                    .andExpect(xpath("//c:filiere", NS).evaluatesTo("PRIVEE"))
                    .andExpect(xpath("//c:codeMedecinFamille", NS).evaluatesTo("CNV-MED-0003"))
                    .andExpect(xpath("//c:carteSoins/c:numero", NS).evaluatesTo("CS-1987654302"))
                    .andExpect(xpath("//c:exerciceAnnuel", NS).evaluatesTo("2026"))
                    .andExpect(xpath("//c:plafond/c:plafondAnnuel", NS).evaluatesTo(450000))
                    .andExpect(xpath("//c:plafond/c:montantConsomme", NS).evaluatesTo(180000))
                    .andExpect(xpath("//c:plafond/c:reliquat", NS).evaluatesTo(270000))
                    .andExpect(xpath("//c:decisionAPCI/c:libelle", NS).evaluatesTo("Insuffisance respiratoire chronique"))
                    .andExpect(xpath("//c:decisionAPCI/c:dureeMois", NS).evaluatesTo(36))
                    .andExpect(xpath("//c:horsPlafond", NS).evaluatesTo("false"));
        }

        @Test
        void salma_droits_fermes_est_une_reponse_normale_selon_le_contrat() {
            soap11.sendRequest(securise(xml(verifierDroits("1987654306", "CNV-ETB-0001", "CONSULTATION"))))
                    .andExpect(noFault())
                    .andExpect(conformeAuContrat())
                    .andExpect(xpath("//c:droitsOuverts", NS).evaluatesTo("false"))
                    .andExpect(xpath("//c:motifFermeture", NS).evaluatesTo("COTISATIONS_INSUFFISANTES"));
        }

        @Test
        void identifiant_inconnu_faute_ASSURE_INCONNU() {
            soap11.sendRequest(securise(xml(verifierDroits("0000000000", "CNV-ETB-0001", "CONSULTATION"))))
                    .andExpect(clientOrSenderFault("Assuré inconnu."))
                    .andExpect(xpath("//c:cnamFault/c:codeErreur", NS).evaluatesTo("ASSURE_INCONNU"))
                    .andExpect(xpath("//c:cnamFault/c:message", NS)
                            .evaluatesTo("Aucun assuré social ne correspond à l'identifiant unique 0000000000."))
                    .andExpect(xpath("//c:cnamFault/c:identifiantUnique", NS).evaluatesTo("0000000000"))
                    .andExpect(xpath("//c:cnamFault/c:horodatage", NS).evaluatesTo("2026-11-17T09:15:02Z"));
        }

        @Test
        void carte_expiree_faute_CARTE_EXPIREE() {
            soap11.sendRequest(securise(xml(verifierDroits("1987654390", "CNV-ETB-0001", "CONSULTATION"))))
                    .andExpect(clientOrSenderFault())
                    .andExpect(xpath("//c:cnamFault/c:codeErreur", NS).evaluatesTo("CARTE_EXPIREE"));
        }

        @Test
        void prestataire_non_conventionne_faute_PRESTATAIRE_NON_CONVENTIONNE() {
            soap11.sendRequest(securise(xml(verifierDroits("1987654301", "CNV-MED-9999", "CONSULTATION"))))
                    .andExpect(clientOrSenderFault())
                    .andExpect(xpath("//c:cnamFault/c:codeErreur", NS).evaluatesTo("PRESTATAIRE_NON_CONVENTIONNE"));
        }

        @Test
        void requete_non_conforme_au_schema_rejetee_avant_l_endpoint() {
            soap11.sendRequest(securise(xml(verifierDroits("abc", "CNV-ETB-0001", "CONSULTATION"))))
                    .andExpect(clientOrSenderFault());
        }

        @Test
        void soap12_meme_operation_et_faute_Sender() {
            soap12.sendRequest(securise(xml(verifierDroits("1987654301", "CNV-ETB-0001", "CONSULTATION"))))
                    .andExpect(noFault())
                    .andExpect(xpath("//c:filiere", NS).evaluatesTo("PUBLIQUE"));
            soap12.sendRequest(securise(xml(verifierDroits("0000000000", "CNV-ETB-0001", "CONSULTATION"))))
                    .andExpect(SoapTestSupport.reponse(message -> {
                        assertThat(message.getSoapBody().getFault()).isInstanceOf(Soap12Fault.class);
                        assertThat(message.getSoapBody().getFault().getFaultCode().getLocalPart()).isEqualTo("Sender");
                    }))
                    .andExpect(xpath("//c:cnamFault/c:codeErreur", NS).evaluatesTo("ASSURE_INCONNU"));
        }
    }

    @Nested
    @Transactional
    class EmettreFeuilleDeSoins {

        @Test
        void salma_hors_urgence_faute_DROITS_FERMES_exemple_du_contrat() {
            soap11.sendRequest(securise(xml(feuilleSalma(false))))
                    .andExpect(clientOrSenderFault("Droits fermés à la date des soins."))
                    .andExpect(xpath("//c:cnamFault/c:codeErreur", NS).evaluatesTo("DROITS_FERMES"))
                    .andExpect(xpath("//c:cnamFault/c:message", NS).evaluatesTo(
                            "Les droits de l'assuré 1987654306 sont fermés au 2026-11-17 (motif : COTISATIONS_INSUFFISANTES)."))
                    .andExpect(xpath("//c:cnamFault/c:identifiantUnique", NS).evaluatesTo("1987654306"));
        }

        @Test
        void salma_en_urgence_feuille_emise_A_REGULARISER_et_signee() {
            AtomicReference<Document> reponse = new AtomicReference<>();
            soap11.sendRequest(securise(xml(feuilleSalma(true))))
                    .andExpect(noFault())
                    .andExpect(conformeAuContrat())
                    .andExpect(xpath("//c:statut", NS).evaluatesTo("A_REGULARISER"))
                    .andExpect(xpath("//c:feuilleDeSoinsCertifiee/c:partCNAM", NS).evaluatesTo(0))
                    .andExpect(xpath("//c:feuilleDeSoinsCertifiee/c:ticketModerateur", NS).evaluatesTo(135000))
                    .andExpect(xpath("//c:feuilleDeSoinsCertifiee/c:reliquatApres", NS).doesNotExist())
                    .andExpect((request, response) -> reponse.set(SoapTestSupport.payload(response)));
            assertThat(SoapTestSupport.signatureValide(SoapTestSupport.feuilleCertifiee(reponse.get()))).isTrue();
            assertThat(SoapTestSupport.certificatKeyInfo(SoapTestSupport.feuilleCertifiee(reponse.get())))
                .isEqualTo(context.getBean(tn.nabd.cnam.adapter.soap.signature.CleDeSignature.class).certificat());
        }

        @Test
        void leila_exemple_du_contrat_part_CNAM_plafonnee_et_signature_XMLDSig_verifiee() {
            AtomicReference<Document> reponse = new AtomicReference<>();
            soap11.sendRequest(securise(exemple("emettreFeuilleDeSoins-request.xml")))
                    .andExpect(noFault())
                    .andExpect(conformeAuContrat())
                    .andExpect((request, response) -> reponse.set(SoapTestSupport.payload(response)));

            Document document = reponse.get();
            assertThat(SoapTestSupport.texte(document, "numeroBS")).matches("BS-2026-\\d{6}");
            assertThat(SoapTestSupport.feuilleCertifiee(document).getAttribute("Id"))
                    .isEqualTo(SoapTestSupport.texte(document, "numeroBS"));
            assertThat(SoapTestSupport.texte(document, "referenceEmetteur")).isEqualTo("0190a000-0000-7000-8005-000000000004");
            assertThat(SoapTestSupport.texte(document, "dateEmission")).isEqualTo("2026-11-17T09:15:02Z");
            assertThat(SoapTestSupport.texte(document, "montantTotal")).isEqualTo("75000");
            assertThat(SoapTestSupport.texte(document, "partCNAM")).isEqualTo("45000");
            assertThat(SoapTestSupport.texte(document, "ticketModerateur")).isEqualTo("30000");
            assertThat(SoapTestSupport.texte(document, "reliquatApres")).isEqualTo("0");
            assertThat(SoapTestSupport.texte(document, "statut")).isEqualTo("ACCEPTEE");
            assertThat(document.getElementsByTagNameNS(SoapTestSupport.CNAM, "decompte").getLength()).isEqualTo(2);
            assertThat(SoapTestSupport.signatureValide(SoapTestSupport.feuilleCertifiee(document))).isTrue();
            assertThat(SoapTestSupport.certificatKeyInfo(SoapTestSupport.feuilleCertifiee(document)))
                .isEqualTo(context.getBean(tn.nabd.cnam.adapter.soap.signature.CleDeSignature.class).certificat());
        }

        @Test
        void une_feuille_alteree_ne_verifie_plus() {
            AtomicReference<Document> reponse = new AtomicReference<>();
            soap11.sendRequest(securise(exemple("emettreFeuilleDeSoins-request.xml")))
                    .andExpect((request, response) -> reponse.set(SoapTestSupport.payload(response)));
            Document document = reponse.get();
            document.getElementsByTagNameNS(SoapTestSupport.CNAM, "partCNAM").item(0).setTextContent("75000");
            assertThat(SoapTestSupport.signatureValide(SoapTestSupport.feuilleCertifiee(document))).isFalse();
        }

        @Test
        void rejeu_de_la_reference_emetteur_renvoie_la_meme_feuille() {
            AtomicReference<String> premier = new AtomicReference<>();
            soap11.sendRequest(securise(exemple("emettreFeuilleDeSoins-request.xml")))
                    .andExpect((request, response) -> premier.set(SoapTestSupport.texte(SoapTestSupport.payload(response), "numeroBS")));
            soap11.sendRequest(securise(exemple("emettreFeuilleDeSoins-request.xml")))
                    .andExpect(noFault())
                    .andExpect(xpath("//c:numeroBS", NS).evaluatesTo(premier.get()))
                    .andExpect(xpath("//c:feuilleDeSoinsCertifiee/c:partCNAM", NS).evaluatesTo(45000))
                    .andExpect(xpath("//c:reliquatApres", NS).evaluatesTo(0));
        }

        @Test
        void depot_tardif_en_remboursement_faute_DELAI_DEPOT_DEPASSE() {
            String tardive = """
                    <emettreFeuilleDeSoins xmlns="http://nabd.tn/cnam/v1"><feuilleDeSoins>
                      <referenceEmetteur>TARDIVE-1</referenceEmetteur><identifiantUnique>1987654304</identifiantUnique>
                      <beneficiaire><qualite>ASSURE_SOCIAL</qualite><rang>0</rang></beneficiaire>
                      <codeConventionnelPrestataire>CNV-MED-0001</codeConventionnelPrestataire>
                      <modePaiement>REMBOURSEMENT</modePaiement>
                      <dateSoins>2026-08-01</dateSoins><dateDepot>2026-10-15</dateDepot><urgence>false</urgence>
                      <actes><acte><codeActe>CS</codeActe><typePrestation>CONSULTATION</typePrestation><lettreCle>Cs</lettreCle>
                        <coefficient>1</coefficient><montantHonoraires>45000</montantHonoraires></acte></actes>
                    </feuilleDeSoins></emettreFeuilleDeSoins>""";
            soap11.sendRequest(securise(xml(tardive)))
                    .andExpect(clientOrSenderFault("Délai de dépôt dépassé."))
                    .andExpect(xpath("//c:cnamFault/c:codeErreur", NS).evaluatesTo("DELAI_DEPOT_DEPASSE"));
        }
    }

    @Nested
    class Consultations {

        @Test
        void historique_certifie_de_mohamed() {
            String requete = """
                    <consulterHistorique xmlns="http://nabd.tn/cnam/v1">
                      <identifiantUnique>1987654303</identifiantUnique>
                      <dateDebut>2026-01-01</dateDebut><dateFin>2026-11-17</dateFin>
                    </consulterHistorique>""";
            soap11.sendRequest(securise(xml(requete)))
                    .andExpect(noFault())
                    .andExpect(conformeAuContrat())
                    .andExpect(xpath("count(//c:bulletins/c:bulletin)", NS).evaluatesTo(2))
                    .andExpect(xpath("//c:bulletins/c:bulletin[2]/c:montantTotal", NS).evaluatesTo(16800))
                    .andExpect(xpath("//c:actes/c:acte[2]/c:lettreCle", NS).evaluatesTo("B"))
                    .andExpect(xpath("//c:actes/c:acte[2]/c:coefficient", NS).evaluatesTo("60"))
                    .andExpect(xpath("count(//c:diagnostics/c:diagnostic)", NS).evaluatesTo(2))
                    .andExpect(xpath("//c:decisionsAPCI/c:decisionAPCI/c:numeroDecision", NS).evaluatesTo("APCI-2025-0003"))
                    .andExpect(xpath("//c:consommationPlafond/c:reliquat", NS).evaluatesTo(487500))
                    .andExpect(xpath("//c:certification/c:certifiePar", NS).evaluatesTo("CNAM (simulation Nabd)"));
        }

        @Test
        void comparaison_exemple_du_contrat() {
            soap11.sendRequest(securise(exemple("comparerPrisesEnCharge-request.xml")))
                    .andExpect(noFault())
                    .andExpect(conformeAuContrat())
                    .andExpect(xpath("//c:garantieA/c:partCNAM", NS).evaluatesTo(31500))
                    .andExpect(xpath("//c:garantieA/c:resteACharge", NS).evaluatesTo(13500))
                    .andExpect(xpath("//c:garantieB/c:tauxApplicable", NS).evaluatesTo(100))
                    .andExpect(xpath("//c:garantieB/c:horsPlafond", NS).evaluatesTo("true"))
                    .andExpect(xpath("//c:ecartPartCNAM", NS).evaluatesTo(-13500))
                    .andExpect(xpath("//c:ecartResteACharge", NS).evaluatesTo(13500))
                    .andExpect(xpath("//c:plusAvantageuse", NS).evaluatesTo("B"));
        }

        @Test
        void dossier_patient_d_ahmed() {
            soap11.sendRequest(securise(exemple("consulterDossierPatient-request.xml")))
                    .andExpect(noFault())
                    .andExpect(conformeAuContrat())
                    .andExpect(xpath("//c:identite/c:nom", NS).evaluatesTo("Ben Salah"))
                    .andExpect(xpath("//c:identite/c:sexe", NS).evaluatesTo("M"))
                    .andExpect(xpath("//c:groupeSanguin", NS).evaluatesTo("A+"))
                    .andExpect(xpath("//c:allergie/c:severite", NS).evaluatesTo("SEVERE"))
                    .andExpect(xpath("count(//c:traitementsEnCours/c:traitement)", NS).evaluatesTo(3))
                    .andExpect(xpath("//c:apci/c:decisionAPCI/c:codeAPCI", NS).evaluatesTo(7))
                    .andExpect(xpath("//c:dateMiseAJour", NS).evaluatesTo("2026-11-17T00:00:00Z"));
        }

        @Test
        void comparaison_avec_medicament_non_remboursable_faute_MEDICAMENT_NON_REMBOURSABLE() {
            String requete = """
                    <comparerPrisesEnCharge xmlns="http://nabd.tn/cnam/v1">
                      <identifiantUnique>1987654302</identifiantUnique>
                      <prestationA><typePrestation>MEDICAMENT_V</typePrestation><codePCT>PCTF000005</codePCT>
                        <quantite>1</quantite><montantFacture>6400</montantFacture></prestationA>
                      <prestationB><typePrestation>MEDICAMENT_I</typePrestation><codePCT>PCTF000013</codePCT>
                        <quantite>1</quantite><montantFacture>11500</montantFacture></prestationB>
                    </comparerPrisesEnCharge>""";
            soap11.sendRequest(securise(xml(requete)))
                    .andExpect(clientOrSenderFault())
                    .andExpect(xpath("//c:cnamFault/c:codeErreur", NS).evaluatesTo("MEDICAMENT_NON_REMBOURSABLE"));
        }
    }
}
