package tn.nabd.cnam.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static tn.nabd.cnam.SeedFixture.AHMED;
import static tn.nabd.cnam.SeedFixture.DR_DRIDI_MEDECIN_FAMILLE;
import static tn.nabd.cnam.SeedFixture.FATMA;
import static tn.nabd.cnam.SeedFixture.HOPITAL_NABD;
import static tn.nabd.cnam.SeedFixture.INCONNU;
import static tn.nabd.cnam.SeedFixture.LEILA;
import static tn.nabd.cnam.SeedFixture.MOHAMED;
import static tn.nabd.cnam.SeedFixture.SALMA;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import tn.nabd.cnam.domain.CnamBusinessException;
import tn.nabd.cnam.domain.CodeErreur;
import tn.nabd.cnam.domain.RequeteInvalideException;
import tn.nabd.cnam.domain.comparaison.Prestation;
import tn.nabd.cnam.domain.droits.DroitsAssurance;
import tn.nabd.cnam.domain.liquidation.FeuilleBuilder;
import tn.nabd.cnam.domain.liquidation.FeuilleCertifiee;
import tn.nabd.cnam.domain.model.Beneficiaire;
import tn.nabd.cnam.domain.model.CategorieMedicament;
import tn.nabd.cnam.domain.model.LettreCle;
import tn.nabd.cnam.domain.model.ResultatComparaison;
import tn.nabd.cnam.domain.model.SeveriteAllergie;
import tn.nabd.cnam.domain.model.StatutFeuille;
import tn.nabd.cnam.domain.model.TypePrestation;
import tn.nabd.cnam.domain.model.dossier.DossierClinique.Antecedent;
import tn.nabd.cnam.domain.model.dossier.DossierPatient;
import tn.nabd.cnam.domain.model.dossier.DossierPatient.Traitement;
import tn.nabd.cnam.domain.model.historique.BulletinArchive.BulletinResume;
import tn.nabd.cnam.domain.model.historique.HistoriqueMedical;

class UseCasesTest {

    private static final Clock HORLOGE = Clock.fixed(Instant.parse("2026-11-17T09:15:02Z"), ZoneOffset.UTC);

    private final InMemoryCnam cnam = new InMemoryCnam();
    private final Plafonds plafonds = new Plafonds(cnam, cnam);
    private final VerifierDroitsCnam verifierDroits = new VerifierDroitsCnam(cnam, cnam, plafonds, HORLOGE);
    private final EmettreFeuilleDeSoins emettre = new EmettreFeuilleDeSoins(cnam, cnam, cnam, plafonds, HORLOGE);
    private final ConsulterHistorique historique = new ConsulterHistorique(cnam, cnam, cnam, plafonds, cnam, HORLOGE);
    private final ComparerPrisesEnCharge comparer = new ComparerPrisesEnCharge(cnam, cnam, plafonds, HORLOGE);
    private final ConsulterDossierPatient dossier = new ConsulterDossierPatient(cnam, cnam, cnam, cnam, HORLOGE);

    @Nested
    class AssureInconnu {

        @Test
        void chaque_operation_repond_ASSURE_INCONNU_pour_un_identifiant_absent() {
            assertInconnu(() -> verifierDroits.executer(INCONNU, Beneficiaire.ASSURE, LocalDate.parse("2026-11-17"),
                    HOPITAL_NABD, TypePrestation.CONSULTATION));
            assertInconnu(() -> emettre.executer(FeuilleBuilder.pour(INCONNU).acte("C").build()));
            assertInconnu(() -> historique.executer(INCONNU, LocalDate.parse("2026-01-01"), LocalDate.parse("2026-11-17")));
            assertInconnu(() -> comparer.executer(INCONNU, cs(false), cs(true)));
            assertInconnu(() -> dossier.executer(INCONNU));
        }

        private void assertInconnu(org.assertj.core.api.ThrowableAssert.ThrowingCallable appel) {
            assertThatThrownBy(appel).isInstanceOfSatisfying(CnamBusinessException.class, fault -> {
                assertThat(fault.codeErreur()).isEqualTo(CodeErreur.ASSURE_INCONNU);
                assertThat(fault.getMessage())
                        .isEqualTo("Aucun assuré social ne correspond à l'identifiant unique 0000000000.");
            });
        }
    }

    @Nested
    class Droits {

        @Test
        void plafond_de_l_exercice_des_soins_avec_consommation_d_ouverture() {
            DroitsAssurance droits = verifierDroits.executer(FATMA, Beneficiaire.ASSURE, LocalDate.parse("2026-11-17"),
                    HOPITAL_NABD, TypePrestation.CONSULTATION);
            assertThat(droits.plafond().plafondAnnuel()).isEqualTo(450000);
            assertThat(droits.plafond().montantConsomme()).isEqualTo(180000);
            assertThat(droits.dateVerification()).isEqualTo(OffsetDateTime.parse("2026-11-17T09:15:02Z"));
        }

        @Test
        void nouvel_exercice_plafond_entier() {
            assertThat(plafonds.etat(cnam.trouver(LEILA).orElseThrow(), 2026).reliquat()).isEqualTo(45000);
            assertThat(plafonds.etat(cnam.trouver(LEILA).orElseThrow(), 2027).reliquat()).isEqualTo(1125000);
            assertThat(plafonds.etat(cnam.trouver(AHMED).orElseThrow(), 2026)).isNull(); // filière publique
        }
    }

    @Nested
    class Emission {

        @Test
        void feuille_numerotee_a_partir_de_la_sequence_du_jeu_et_plafond_impute() {
            FeuilleCertifiee premiere = emettre.executer(FeuilleBuilder.pour(FATMA).reference("INT-1")
                    .chez(DR_DRIDI_MEDECIN_FAMILLE).acte("C").build());
            FeuilleCertifiee seconde = emettre.executer(FeuilleBuilder.pour(FATMA).reference("INT-2")
                    .chez(DR_DRIDI_MEDECIN_FAMILLE).acte("C").build());

            assertThat(premiere.numeroBs()).isEqualTo("BS-2026-000101");
            assertThat(seconde.numeroBs()).isEqualTo("BS-2026-000102");
            assertThat(premiere.dateEmission()).isEqualTo(OffsetDateTime.parse("2026-11-17T09:15:02Z"));
            assertThat(premiere.liquidation().reliquatApres()).isEqualTo(249000);
            assertThat(seconde.liquidation().reliquatApres()).isEqualTo(228000);
            assertThat(cnam.consomme(FATMA, 2026)).isEqualTo(180000 + 2 * 21000);
            assertThat(cnam.verrous).isEqualTo(2);
        }

        @Test
        void rejeu_de_la_meme_reference_renvoie_la_meme_feuille_sans_double_imputation() {
            FeuilleCertifiee premiere = emettre.executer(FeuilleBuilder.pour(LEILA).reference("0190a000-0000-7000-8005-000000000004")
                    .enRemboursement().urgence().acte("CS-URG").acte("ECG").build());
            FeuilleCertifiee rejeu = emettre.executer(FeuilleBuilder.pour(LEILA).reference("0190a000-0000-7000-8005-000000000004")
                    .enRemboursement().urgence().acte("CS-URG").acte("ECG").build());

            assertThat(rejeu).isEqualTo(premiere);
            assertThat(cnam.feuillesEmises()).isEqualTo(1);
            assertThat(cnam.consomme(LEILA, 2026)).isEqualTo(1125000);
        }

        @Test
        void reference_deja_utilisee_pour_un_autre_assure_est_invalide() {
            emettre.executer(FeuilleBuilder.pour(FATMA).reference("INT-X").chez(DR_DRIDI_MEDECIN_FAMILLE).acte("C").build());
            assertThatThrownBy(() -> emettre.executer(FeuilleBuilder.pour(MOHAMED).reference("INT-X")
                    .chez(DR_DRIDI_MEDECIN_FAMILLE).acte("C").build()))
                    .isInstanceOf(RequeteInvalideException.class);
        }

        @Test
        void rejet_devient_une_faute_metier_et_rien_n_est_emis() {
            assertThatThrownBy(() -> emettre.executer(FeuilleBuilder.pour(SALMA).acte("CS-URG").build()))
                    .isInstanceOfSatisfying(CnamBusinessException.class, fault -> {
                        assertThat(fault.codeErreur()).isEqualTo(CodeErreur.DROITS_FERMES);
                        assertThat(fault.identifiantUnique()).isEqualTo(SALMA);
                    });
            assertThat(cnam.feuillesEmises()).isZero();
            assertThat(emettre.executer(FeuilleBuilder.pour(FATMA).reference("INT-9").chez(DR_DRIDI_MEDECIN_FAMILLE)
                    .acte("C").build()).numeroBs()).isEqualTo("BS-2026-000101");
        }

        @Test
        void urgence_droits_fermes_emise_A_REGULARISER_et_archivee() {
            FeuilleCertifiee feuille = emettre.executer(FeuilleBuilder.pour(SALMA).reference("INT-SALMA").urgence()
                    .acte("TRANSPORT-AMB").acte("CS-URG").acte("ECG").build());
            assertThat(feuille.liquidation().statut()).isEqualTo(StatutFeuille.A_REGULARISER);
            assertThat(feuille.liquidation().partCnam()).isZero();

            HistoriqueMedical historiqueSalma = historique.executer(SALMA, LocalDate.parse("2026-11-01"),
                    LocalDate.parse("2026-11-30"));
            assertThat(historiqueSalma.bulletins()).extracting(BulletinResume::statut)
                    .containsExactly(StatutFeuille.A_REGULARISER);
            assertThat(historiqueSalma.actes()).hasSize(3);
        }
    }

    @Nested
    class Historique {

        @Test
        void historique_certifie_de_mohamed_exemple_du_contrat() {
            HistoriqueMedical h = historique.executer(MOHAMED, LocalDate.parse("2026-01-01"), LocalDate.parse("2026-11-17"));

            assertThat(h.bulletins()).extracting(BulletinResume::numeroBs)
                    .containsExactly("BS-2026-000005", "BS-2026-000006");
            assertThat(h.actes()).extracting(a -> a.codeActe()).containsExactly("C", "BIO-HBA1C");
            assertThat(h.actes().get(1).lettreCle()).isEqualTo(LettreCle.B);
            assertThat(h.actes().get(1).coefficient()).isEqualByComparingTo(new BigDecimal("60"));
            assertThat(h.diagnostics()).extracting(Antecedent::codeCim10).containsExactly("E11.9", "I25.1");
            assertThat(h.decisionsApci()).extracting(d -> d.numeroDecision()).containsExactly("APCI-2025-0003");
            assertThat(h.consommationPlafond().plafondAnnuel()).isEqualTo(900000);
            assertThat(h.consommationPlafond().montantConsomme()).isEqualTo(412500);
            assertThat(h.consommationPlafond().reliquat()).isEqualTo(487500);
            assertThat(h.certification().certifiePar()).isEqualTo("CNAM (simulation Nabd)");
            assertThat(h.certification().referenceCertification()).isEqualTo("HIST-1987654303-20261117-0001");
        }

        @Test
        void bornes_incluses_et_periode_inversee_invalide() {
            assertThat(historique.executer(LEILA, LocalDate.parse("2026-01-10"), LocalDate.parse("2026-05-15")).bulletins())
                    .extracting(BulletinResume::numeroBs).containsExactly("BS-2026-000008", "BS-2026-000007");
            assertThatThrownBy(() -> historique.executer(LEILA, LocalDate.parse("2026-05-15"), LocalDate.parse("2026-01-10")))
                    .isInstanceOf(RequeteInvalideException.class);
        }

        @Test
        void bulletin_rejete_conserve_son_motif() {
            BulletinResume rejete = historique.executer(LEILA, LocalDate.parse("2026-01-01"), LocalDate.parse("2026-12-31"))
                    .bulletins().stream().filter(b -> b.statut() == StatutFeuille.REJETEE).findFirst().orElseThrow();
            assertThat(rejete.motifRejet()).isEqualTo(CodeErreur.DELAI_DEPOT_DEPASSE);
        }
    }

    @Nested
    class Comparaison {

        @Test
        void exemple_du_contrat_pour_mohamed() {
            var comparaison = comparer.executer(MOHAMED, cs(false), cs(true));
            assertThat(comparaison.garantieA().partCnam()).isEqualTo(31500);
            assertThat(comparaison.garantieB().partCnam()).isEqualTo(45000);
            assertThat(comparaison.plusAvantageuse()).isEqualTo(ResultatComparaison.B);
        }
    }

    @Nested
    class DossierPatientDpi {

        @Test
        void dossier_d_ahmed_identite_antecedents_allergies_traitements_et_APCI() {
            DossierPatient d = dossier.executer(AHMED);

            assertThat(d.identite().nom()).isEqualTo("Ben Salah");
            assertThat(d.identite().prenom()).isEqualTo("Ahmed");
            assertThat(d.identite().dateNaissance()).isEqualTo(LocalDate.parse("1959-03-14"));
            assertThat(d.groupeSanguin()).isEqualTo("A+");
            assertThat(d.antecedents()).extracting(Antecedent::codeCim10).containsExactly("I50.9", "I10");
            assertThat(d.allergies()).singleElement().satisfies(allergie -> {
                assertThat(allergie.substance()).isEqualTo("Pénicilline");
                assertThat(allergie.severite()).isEqualTo(SeveriteAllergie.SEVERE);
            });
            assertThat(d.traitementsEnCours()).extracting(Traitement::codePct)
                    .containsExactly("PCTF000001", "PCTF000002", "PCTF000003");
            assertThat(d.traitementsEnCours().get(1).categorie()).isEqualTo(CategorieMedicament.V);
            assertThat(d.traitementsEnCours().get(1).nomCommercial()).isEqualTo("FURONABD 40 mg");
            assertThat(d.apci()).extracting(a -> a.numeroDecision()).containsExactly("APCI-2025-0001");
            assertThat(d.certification().referenceCertification()).startsWith("DPI-1987654301-20261117-");
        }

        @Test
        void l_assure_de_test_a_un_dossier_minimal() {
            DossierPatient d = dossier.executer("1987654390");
            assertThat(d.identite().prenom()).isEqualTo("Carte Expirée");
            assertThat(d.traitementsEnCours()).isEmpty();
        }
    }

    private static Prestation cs(boolean lieApci) {
        return Prestation.acte("Cs", TypePrestation.CONSULTATION, LettreCle.CS, BigDecimal.ONE, 45000, lieApci);
    }
}
