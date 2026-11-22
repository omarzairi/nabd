package tn.nabd.cnam.domain.model;

import static org.assertj.core.api.Assertions.assertThat;
import static tn.nabd.cnam.SeedFixture.AHMED;
import static tn.nabd.cnam.SeedFixture.LEILA;

import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import tn.nabd.cnam.SeedFixture;

class DomainModelTest {

    @Test
    void decisionApciAccordeeCouvreLesSoinsPendantSaDuree() {
        DecisionApci apci = SeedFixture.assure(AHMED).decisionsApci().getFirst(); // 2025-03-01, 36 mois
        assertThat(apci.activeLe(LocalDate.parse("2026-11-17"))).isTrue();
        assertThat(apci.activeLe(LocalDate.parse("2025-03-01"))).isTrue();
        assertThat(apci.activeLe(LocalDate.parse("2028-02-29"))).isTrue();
        assertThat(apci.activeLe(LocalDate.parse("2028-03-01"))).isFalse();
        assertThat(apci.activeLe(LocalDate.parse("2025-02-28"))).isFalse();
        assertThat(apci.libelle()).isEqualTo("Insuffisance cardiaque et troubles du rythme");
    }

    @Test
    void decisionApciEnCoursNOuvreAucunDroit() {
        DecisionApci enCours = SeedFixture.assure(LEILA).decisionsApci().getFirst();
        assertThat(enCours.statut()).isEqualTo(StatutDecisionApci.EN_COURS);
        assertThat(enCours.activeLe(LocalDate.parse("2026-11-17"))).isFalse();
        assertThat(SeedFixture.assure(LEILA).apciActivesLe(LocalDate.parse("2026-11-17"))).isEmpty();
    }

    @ParameterizedTest(name = "{0} ayants droit -> {1}")
    @CsvSource({"0, 450000", "1, 675000", "2, 900000", "3, 1125000", "4, 1350000", "9, 1350000"})
    void plafondAnnuelSelonLeNombreDAyantsDroit(int ayantsDroit, long plafond) {
        assertThat(SeedFixture.referentiel().plafondAnnuel(ayantsDroit)).isEqualTo(plafond);
    }

    @Test
    void lesPlafondsDuJeuDeDonneesSontCoherentsAvecLeBaremeEtLeReliquat() {
        SeedFixture.seed().cnam().insured().stream().filter(insured -> insured.plafond() != null).forEach(insured -> {
            assertThat(insured.plafond().ceilingMillimes())
                    .as("plafond de %s", insured.identifiantUnique())
                    .isEqualTo(SeedFixture.referentiel().plafondAnnuel(insured.dependants()));
            assertThat(insured.plafond().remainingMillimes())
                    .isEqualTo(insured.plafond().ceilingMillimes() - insured.plafond().consumedMillimes());
        });
    }

    @ParameterizedTest(name = "{0} rang {1} -> {2}")
    @CsvSource({
            "ASSURE_SOCIAL, 0, true", "ASSURE_SOCIAL, 1, false", "CONJOINT, 0, true", "ENFANT, 0, false",
            "ENFANT, 3, true", "ASCENDANT, 1, true", "ASCENDANT, 2, true", "ASCENDANT, 3, false"})
    void rangCoherentAvecLaQualite(Qualite qualite, int rang, boolean coherent) {
        assertThat(new Beneficiaire(qualite, rang).rangCoherent()).isEqualTo(coherent);
    }

    @Test
    void pourcentageArrondiAuMillimeLePlusProche() {
        assertThat(Montants.pourcentage(30000, 70)).isEqualTo(21000);
        assertThat(Montants.pourcentage(2100, 40)).isEqualTo(840);
        assertThat(Montants.pourcentage(3, 85)).isEqualTo(3);   // 2.55 -> 3
        assertThat(Montants.pourcentage(1, 50)).isEqualTo(1);   // 0.5 -> 1
        assertThat(Montants.pourcentage(1, 40)).isZero();       // 0.4 -> 0
        assertThat(Montants.enDinars(45000)).isEqualTo("45,000 TND");
        assertThat(Montants.enDinars(1080500)).isEqualTo("1080,500 TND");
    }

    @Test
    void leJeuDeDonneesEstEntierementCharge() {
        assertThat(SeedFixture.mapper().assures()).hasSize(7);
        assertThat(SeedFixture.mapper().dossiers()).hasSize(7);
        assertThat(SeedFixture.mapper().bulletins()).hasSize(9);
        assertThat(SeedFixture.mapper().prochainNumeroBulletin()).isEqualTo(101);
        assertThat(SeedFixture.referentiel().medicaments()).hasSize(13);
        assertThat(SeedFixture.referentiel().libellesApci()).hasSize(24);
        assertThat(SeedFixture.referentiel().prestataires()).containsKey("CNV-MED-9999");
    }
}
