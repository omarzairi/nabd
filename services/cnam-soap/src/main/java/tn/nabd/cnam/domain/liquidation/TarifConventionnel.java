package tn.nabd.cnam.domain.liquidation;

import java.math.BigDecimal;
import java.util.Objects;
import tn.nabd.cnam.domain.RequeteInvalideException;
import tn.nabd.cnam.domain.model.LettreCle;
import tn.nabd.cnam.domain.model.Montants;
import tn.nabd.cnam.domain.referentiel.Referentiel;
import tn.nabd.cnam.domain.referentiel.Referentiel.TrancheKe;

/**
 * Conventional tariff of an act (conventions sectorielles 2020, values 2021): coefficient × value of the key letter.
 * Exceptions: KE coefficients covered by a band (41–90) have a flat fee and KE above the last band use the dedicated
 * per-KE value; FORFAIT acts take the catalogue flat fee of the act.
 */
public final class TarifConventionnel {

    private final Referentiel referentiel;

    public TarifConventionnel(Referentiel referentiel) {
        this.referentiel = Objects.requireNonNull(referentiel, "referentiel");
    }

    /** Tariff in millimes of an act coded {@code lettre} × {@code coefficient}. */
    public long tarif(LettreCle lettre, BigDecimal coefficient, String codeActe) {
        if (coefficient.signum() <= 0) {
            throw new RequeteInvalideException("Le coefficient de l'acte " + codeActe + " doit être positif.");
        }
        return switch (lettre) {
            case FORFAIT -> referentiel.acte(codeActe)
                    .map(acte -> Montants.multiplier(coefficient, acte.tarif()))
                    .orElseThrow(() -> new RequeteInvalideException(
                            "L'acte au forfait " + codeActe + " est absent du catalogue des actes."));
            case KE -> tarifKe(coefficient);
            default -> Montants.multiplier(coefficient, valeur(lettre));
        };
    }

    private long tarifKe(BigDecimal coefficient) {
        if (referentiel.tranchesKe().isEmpty()) {
            return Montants.multiplier(coefficient, valeur(LettreCle.KE));
        }
        TrancheKe premiere = referentiel.tranchesKe().getFirst();
        if (coefficient.compareTo(BigDecimal.valueOf(premiere.de() - 1L)) <= 0) {
            return Montants.multiplier(coefficient, valeur(LettreCle.KE));
        }
        for (TrancheKe tranche : referentiel.tranchesKe()) {
            if (coefficient.compareTo(BigDecimal.valueOf(tranche.a())) <= 0) {
                return tranche.forfait();
            }
        }
        return Montants.multiplier(coefficient, referentiel.valeurKeAuDela90());
    }

    private long valeur(LettreCle lettre) {
        return referentiel.valeurLettre(lettre).orElseThrow(() ->
                new IllegalStateException("No value configured for key letter " + lettre.code()));
    }
}
