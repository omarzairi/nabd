package tn.nabd.cnam.domain.liquidation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import tn.nabd.cnam.SeedFixture;
import tn.nabd.cnam.domain.RequeteInvalideException;
import tn.nabd.cnam.domain.model.LettreCle;

class TarifConventionnelTest {

    private final TarifConventionnel tarif = new TarifConventionnel(SeedFixture.referentiel());

    @ParameterizedTest(name = "{0} {1} -> {2} millimes")
    @CsvSource({
            // coefficient x value of the key letter (values 2021, seed keyLetters)
            "C,   1,    30000",
            "Cs,  1,    45000",
            "KC,  2,    12000",
            "B,   60,   16800",
            "Z,   10,   15000",
            "KINE_SEANCE, 1, 11500",
            // KE <= 40: 3,000 TND per KE
            "KE,  10,   30000",
            "KE,  40,   120000",
            // KE 41-90: flat fees per band
            "KE,  41,   135000",
            "KE,  50,   135000",
            "KE,  55,   150000",
            "KE,  70,   157500",
            "KE,  80,   165000",
            "KE,  90,   172500",
            // KE > 90: 1,800 TND per KE
            "KE,  95,   171000",
            // decimal coefficient, rounded half-up to the millime
            "B,   0.5,  140",
            "KE,  2.5,  7500",
    })
    void tarifEstCoefficientFoisValeurDeLaLettre(String lettre, BigDecimal coefficient, long attendu) {
        assertThat(tarif.tarif(LettreCle.depuisCode(lettre), coefficient, "ACTE-QUELCONQUE")).isEqualTo(attendu);
    }

    @Test
    void forfaitPrendLeTarifDuCatalogueMultiplieParLeCoefficient() {
        assertThat(tarif.tarif(LettreCle.FORFAIT, BigDecimal.ONE, "TRANSPORT-AMB")).isEqualTo(60000);
        assertThat(tarif.tarif(LettreCle.FORFAIT, new BigDecimal("2"), "TRANSPORT-AMB")).isEqualTo(120000);
    }

    @Test
    void forfaitInconnuDuCatalogueEstUneRequeteInvalide() {
        assertThatThrownBy(() -> tarif.tarif(LettreCle.FORFAIT, BigDecimal.ONE, "INCONNU"))
                .isInstanceOf(RequeteInvalideException.class)
                .hasMessageContaining("INCONNU");
    }
}
