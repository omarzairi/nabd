package tn.nabd.cnam.domain.droits;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static tn.nabd.cnam.SeedFixture.AHMED;
import static tn.nabd.cnam.SeedFixture.CARTE_EXPIREE;
import static tn.nabd.cnam.SeedFixture.FATMA;
import static tn.nabd.cnam.SeedFixture.HOPITAL_NABD;
import static tn.nabd.cnam.SeedFixture.LEILA;
import static tn.nabd.cnam.SeedFixture.NON_CONVENTIONNE;
import static tn.nabd.cnam.SeedFixture.SALMA;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.Year;
import org.junit.jupiter.api.Test;
import tn.nabd.cnam.SeedFixture;
import tn.nabd.cnam.domain.CnamBusinessException;
import tn.nabd.cnam.domain.CodeErreur;
import tn.nabd.cnam.domain.model.Beneficiaire;
import tn.nabd.cnam.domain.model.CaisseAffiliation;
import tn.nabd.cnam.domain.model.DecisionApci;
import tn.nabd.cnam.domain.model.EtatPlafond;
import tn.nabd.cnam.domain.model.Filiere;
import tn.nabd.cnam.domain.model.MotifFermeture;
import tn.nabd.cnam.domain.model.Qualite;
import tn.nabd.cnam.domain.model.TypePrestation;

class VerificateurDroitsTest {

    private static final LocalDate SOINS = LocalDate.parse("2026-11-17");
    private static final OffsetDateTime MAINTENANT = OffsetDateTime.parse("2026-11-17T09:15:02Z");

    private final VerificateurDroits verificateur = new VerificateurDroits(SeedFixture.referentiel());

    private DroitsAssurance verifier(String identifiant, TypePrestation type, EtatPlafond plafond) {
        return verificateur.verifier(SeedFixture.assure(identifiant), Beneficiaire.ASSURE, SOINS, HOPITAL_NABD, type,
                plafond, MAINTENANT);
    }

    @Test
    void ahmed_droits_ouverts_filiere_publique_APCI_active_sans_plafond() {
        DroitsAssurance droits = verifier(AHMED, TypePrestation.CONSULTATION, null);

        assertThat(droits.droitsOuverts()).isTrue();
        assertThat(droits.motifFermeture()).isNull();
        assertThat(droits.filiere()).isEqualTo(Filiere.PUBLIQUE);
        assertThat(droits.caisseAffiliation()).isEqualTo(CaisseAffiliation.CNRPS);
        assertThat(droits.apciActives()).extracting(DecisionApci::numeroDecision).containsExactly("APCI-2025-0001");
        assertThat(droits.apciActives().getFirst().codeApci()).isEqualTo(7);
        assertThat(droits.plafond()).isNull();
        assertThat(droits.tauxApplicable()).isEqualTo(70);
        assertThat(droits.horsPlafond()).isTrue(); // pas de plafond annuel en filière publique
        assertThat(droits.exerciceAnnuel()).isEqualTo(Year.of(2026));
        assertThat(droits.dateVerification()).isEqualTo(MAINTENANT);
    }

    @Test
    void fatma_filiere_privee_plafond_et_medecin_de_famille_exemple_du_contrat() {
        DroitsAssurance droits = verifier(FATMA, TypePrestation.CONSULTATION, new EtatPlafond(2026, 450000, 180000));

        assertThat(droits.filiere()).isEqualTo(Filiere.PRIVEE);
        assertThat(droits.codeMedecinFamille()).isEqualTo("CNV-MED-0003");
        assertThat(droits.carteSoins().numero()).isEqualTo("CS-1987654302");
        assertThat(droits.plafond().reliquat()).isEqualTo(270000);
        assertThat(droits.apciActives()).extracting(DecisionApci::libelle)
                .containsExactly("Insuffisance respiratoire chronique");
        assertThat(droits.horsPlafond()).isFalse();
    }

    @Test
    void transport_sanitaire_hors_plafond_meme_en_filiere_plafonnee() {
        DroitsAssurance droits = verifier(LEILA, TypePrestation.TRANSPORT_SANITAIRE, new EtatPlafond(2026, 1125000, 1080000));
        assertThat(droits.tauxApplicable()).isEqualTo(100);
        assertThat(droits.horsPlafond()).isTrue();
        assertThat(droits.apciActives()).isEmpty(); // APCI EN_COURS
    }

    @Test
    void salma_droits_fermes_est_une_reponse_et_non_une_faute() {
        DroitsAssurance droits = verifier(SALMA, TypePrestation.CONSULTATION, null);
        assertThat(droits.droitsOuverts()).isFalse();
        assertThat(droits.motifFermeture()).isEqualTo(MotifFermeture.COTISATIONS_INSUFFISANTES);
    }

    @Test
    void carte_expiree_a_la_date_des_soins_faute_CARTE_EXPIREE() {
        assertThatThrownBy(() -> verifier(CARTE_EXPIREE, TypePrestation.CONSULTATION, new EtatPlafond(2026, 450000, 0)))
                .isInstanceOfSatisfying(CnamBusinessException.class, fault -> {
                    assertThat(fault.codeErreur()).isEqualTo(CodeErreur.CARTE_EXPIREE);
                    assertThat(fault.identifiantUnique()).isEqualTo(CARTE_EXPIREE);
                    assertThat(fault.getMessage()).contains("2026-06-30");
                });
    }

    @Test
    void prestataire_non_conventionne_faute_PRESTATAIRE_NON_CONVENTIONNE() {
        assertThatThrownBy(() -> verificateur.verifier(SeedFixture.assure(AHMED), Beneficiaire.ASSURE, SOINS,
                NON_CONVENTIONNE, TypePrestation.CONSULTATION, null, MAINTENANT))
                .isInstanceOfSatisfying(CnamBusinessException.class, fault ->
                        assertThat(fault.codeErreur()).isEqualTo(CodeErreur.PRESTATAIRE_NON_CONVENTIONNE));
    }

    @Test
    void beneficiaire_inexistant_ou_rang_incoherent_faute_ASSURE_INCONNU() {
        // Fatma n'a aucun ayant droit
        assertThatThrownBy(() -> verificateur.verifier(SeedFixture.assure(FATMA), new Beneficiaire(Qualite.CONJOINT, 0),
                SOINS, HOPITAL_NABD, TypePrestation.CONSULTATION, new EtatPlafond(2026, 450000, 180000), MAINTENANT))
                .isInstanceOfSatisfying(CnamBusinessException.class, fault ->
                        assertThat(fault.codeErreur()).isEqualTo(CodeErreur.ASSURE_INCONNU));
        assertThatThrownBy(() -> verificateur.verifier(SeedFixture.assure(AHMED), new Beneficiaire(Qualite.ENFANT, 0),
                SOINS, HOPITAL_NABD, TypePrestation.CONSULTATION, null, MAINTENANT))
                .isInstanceOfSatisfying(CnamBusinessException.class, fault ->
                        assertThat(fault.codeErreur()).isEqualTo(CodeErreur.ASSURE_INCONNU));
    }

    @Test
    void ayant_droit_d_un_assure_avec_ayants_droit_est_accepte() {
        DroitsAssurance droits = verificateur.verifier(SeedFixture.assure(AHMED), new Beneficiaire(Qualite.CONJOINT, 0),
                SOINS, HOPITAL_NABD, TypePrestation.CONSULTATION, null, MAINTENANT);
        assertThat(droits.beneficiaire().qualite()).isEqualTo(Qualite.CONJOINT);
    }
}
