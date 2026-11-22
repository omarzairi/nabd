package tn.nabd.cnam.domain.comparaison;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static tn.nabd.cnam.SeedFixture.AHMED;
import static tn.nabd.cnam.SeedFixture.FATMA;
import static tn.nabd.cnam.SeedFixture.LEILA;
import static tn.nabd.cnam.SeedFixture.MOHAMED;

import java.math.BigDecimal;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import tn.nabd.cnam.SeedFixture;
import tn.nabd.cnam.domain.CnamBusinessException;
import tn.nabd.cnam.domain.CodeErreur;
import tn.nabd.cnam.domain.RequeteInvalideException;
import tn.nabd.cnam.domain.comparaison.Comparaison.Garantie;
import tn.nabd.cnam.domain.model.EtatPlafond;
import tn.nabd.cnam.domain.model.Filiere;
import tn.nabd.cnam.domain.model.LettreCle;
import tn.nabd.cnam.domain.model.ResultatComparaison;
import tn.nabd.cnam.domain.model.TypePrestation;

class ComparateurTest {

    private static final LocalDate AUJOURD_HUI = LocalDate.parse("2026-11-17");

    private final Comparateur comparateur = new Comparateur(SeedFixture.referentiel());

    private static Prestation consultationSpecialiste(String libelle, boolean lieApci) {
        return Prestation.acte(libelle, TypePrestation.CONSULTATION, LettreCle.CS, BigDecimal.ONE, 45000, lieApci);
    }

    @Test
    void exemple_du_contrat_consultation_ordinaire_contre_consultation_APCI() {
        Comparaison comparaison = comparateur.comparer(SeedFixture.assure(MOHAMED), new EtatPlafond(2026, 900000, 412500),
                AUJOURD_HUI,
                consultationSpecialiste("Consultation de cardiologie (maladie ordinaire)", false),
                consultationSpecialiste("Consultation d'endocrinologie (suivi du diabète, APCI)", true));

        assertThat(comparaison.identifiantUnique()).isEqualTo(MOHAMED);
        assertThat(comparaison.filiere()).isEqualTo(Filiere.PRIVEE);
        Garantie a = comparaison.garantieA();
        assertThat(a.libelle()).isEqualTo("Consultation de cardiologie (maladie ordinaire)");
        assertThat(a.tauxApplicable()).isEqualTo(70);
        assertThat(a.baseRemboursement()).isEqualTo(45000);
        assertThat(a.partCnam()).isEqualTo(31500);
        assertThat(a.resteACharge()).isEqualTo(13500);
        assertThat(a.horsPlafond()).isFalse();
        assertThat(a.plafonneParReliquat()).isFalse();
        Garantie b = comparaison.garantieB();
        assertThat(b.tauxApplicable()).isEqualTo(100);
        assertThat(b.partCnam()).isEqualTo(45000);
        assertThat(b.resteACharge()).isZero();
        assertThat(b.horsPlafond()).isTrue();
        assertThat(comparaison.ecartPartCnam()).isEqualTo(-13500);
        assertThat(comparaison.ecartResteACharge()).isEqualTo(13500);
        assertThat(comparaison.plusAvantageuse()).isEqualTo(ResultatComparaison.B);
    }

    @Test
    void la_part_CNAM_simulee_est_reduite_au_reliquat() {
        Comparaison comparaison = comparateur.comparer(SeedFixture.assure(LEILA), new EtatPlafond(2026, 1125000, 1100000),
                AUJOURD_HUI, consultationSpecialiste("Cs", false),
                Prestation.acte("Transport", TypePrestation.TRANSPORT_SANITAIRE, LettreCle.FORFAIT, BigDecimal.ONE,
                        60000, false));

        assertThat(comparaison.garantieA().partCnam()).isEqualTo(25000);
        assertThat(comparaison.garantieA().plafonneParReliquat()).isTrue();
        assertThat(comparaison.garantieB().partCnam()).isEqualTo(60000);
        assertThat(comparaison.garantieB().horsPlafond()).isTrue();
        assertThat(comparaison.plusAvantageuse()).isEqualTo(ResultatComparaison.B);
    }

    @Test
    void medicaments_compares_sur_le_tarif_de_reference_de_leur_categorie() {
        Comparaison comparaison = comparateur.comparer(SeedFixture.assure(FATMA), new EtatPlafond(2026, 450000, 180000),
                AUJOURD_HUI,
                Prestation.medicament("Tiotropium", TypePrestation.MEDICAMENT_E, "PCTF000006", 1, 42000, false),
                Prestation.medicament("Tiotropium APCI", TypePrestation.MEDICAMENT_E, "PCTF000006", 1, 42000, true));

        assertThat(comparaison.garantieA().baseRemboursement()).isEqualTo(38500);
        assertThat(comparaison.garantieA().partCnam()).isEqualTo(32725);
        assertThat(comparaison.garantieB().partCnam()).isEqualTo(38500);
        assertThat(comparaison.ecartResteACharge()).isEqualTo(9275 - 3500);
    }

    @Test
    void prestations_identiques_sont_equivalentes_et_la_filiere_publique_est_hors_plafond() {
        Comparaison comparaison = comparateur.comparer(SeedFixture.assure(AHMED), null, AUJOURD_HUI,
                consultationSpecialiste("A", false), consultationSpecialiste("B", false));
        assertThat(comparaison.plusAvantageuse()).isEqualTo(ResultatComparaison.EQUIVALENTES);
        assertThat(comparaison.garantieA().horsPlafond()).isTrue();
        assertThat(comparaison.ecartPartCnam()).isZero();
    }

    @Test
    void lien_APCI_simule_sans_APCI_active_reste_au_taux_de_droit_commun() {
        Comparaison comparaison = comparateur.comparer(SeedFixture.assure(LEILA), new EtatPlafond(2026, 1125000, 1080000),
                AUJOURD_HUI, consultationSpecialiste("A", true), consultationSpecialiste("B", false));
        assertThat(comparaison.garantieA().tauxApplicable()).isEqualTo(70);
    }

    @Test
    void medicament_non_remboursable_faute_MEDICAMENT_NON_REMBOURSABLE() {
        assertThatThrownBy(() -> comparateur.comparer(SeedFixture.assure(FATMA), new EtatPlafond(2026, 450000, 180000),
                AUJOURD_HUI, consultationSpecialiste("A", false),
                Prestation.medicament("Vitamine D", TypePrestation.MEDICAMENT_I, "PCTF000013", 1, 11500, false)))
                .isInstanceOfSatisfying(CnamBusinessException.class, fault ->
                        assertThat(fault.codeErreur()).isEqualTo(CodeErreur.MEDICAMENT_NON_REMBOURSABLE));
    }

    @Test
    void une_prestation_doit_etre_un_acte_ou_un_medicament() {
        assertThatThrownBy(() -> new Prestation("?", TypePrestation.CONSULTATION, LettreCle.C, BigDecimal.ONE,
                "PCTF000001", 1, 1000, false)).isInstanceOf(RequeteInvalideException.class);
    }
}
