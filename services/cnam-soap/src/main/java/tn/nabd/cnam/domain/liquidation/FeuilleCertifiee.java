package tn.nabd.cnam.domain.liquidation;

import java.time.OffsetDateTime;
import java.util.Objects;
import tn.nabd.cnam.domain.model.StatutFeuille;

/**
 * Care sheet issued and certified by the CNAM: its number, issue date and liquidation. Only ACCEPTEE and
 * A_REGULARISER sheets are issued; a rejection is a business fault.
 *
 * @param exercice fiscal year of the care date, on which the ceiling imputation is booked
 */
public record FeuilleCertifiee(
        String numeroBs,
        String referenceEmetteur,
        String identifiantUnique,
        OffsetDateTime dateEmission,
        int exercice,
        Liquidation liquidation) {

    public FeuilleCertifiee {
        Objects.requireNonNull(numeroBs, "numeroBs");
        Objects.requireNonNull(referenceEmetteur, "referenceEmetteur");
        Objects.requireNonNull(identifiantUnique, "identifiantUnique");
        Objects.requireNonNull(dateEmission, "dateEmission");
        Objects.requireNonNull(liquidation, "liquidation");
        if (liquidation.statut() == StatutFeuille.REJETEE) {
            throw new IllegalArgumentException("a rejected sheet is never issued");
        }
    }

    /** Sheet number format (hypothesis): {@code BS-<year>-<6 digits>}. */
    public static String numero(int annee, long sequence) {
        return String.format("BS-%04d-%06d", annee, sequence);
    }
}
