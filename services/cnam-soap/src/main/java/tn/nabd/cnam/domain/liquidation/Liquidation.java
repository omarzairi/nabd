package tn.nabd.cnam.domain.liquidation;

import java.util.List;
import java.util.Objects;
import java.util.Optional;
import tn.nabd.cnam.domain.CodeErreur;
import tn.nabd.cnam.domain.model.StatutFeuille;

/**
 * Outcome of the liquidation of a care sheet.
 *
 * @param rejet             reason when {@code statut = REJETEE}, otherwise {@code null}
 * @param reliquatApres     remaining annual ceiling after imputation (filières with a ceiling), otherwise {@code null}
 * @param horsPlafond       {@code true} when no line is subject to the annual ceiling
 * @param imputationPlafond part of the CNAM share imputed on the annual ceiling
 */
public record Liquidation(
        StatutFeuille statut,
        Rejet rejet,
        List<Decompte> decomptes,
        long montantTotal,
        long partCnam,
        long ticketModerateur,
        Long reliquatApres,
        boolean horsPlafond,
        long imputationPlafond) {

    public Liquidation {
        Objects.requireNonNull(statut, "statut");
        decomptes = List.copyOf(decomptes);
        if ((statut == StatutFeuille.REJETEE) != (rejet != null)) {
            throw new IllegalArgumentException("a rejection reason is required exactly when the sheet is REJETEE");
        }
        if (montantTotal != partCnam + ticketModerateur) {
            throw new IllegalArgumentException("montantTotal != partCNAM + ticketModerateur");
        }
    }

    static Liquidation rejetee(Rejet rejet, long montantTotal) {
        return new Liquidation(StatutFeuille.REJETEE, rejet, List.of(), montantTotal, 0, montantTotal, null, false, 0);
    }

    public Optional<Rejet> motifRejet() {
        return Optional.ofNullable(rejet);
    }

    /** Business reason of a rejection, with the French message returned in the SOAP fault. */
    public record Rejet(CodeErreur code, String message) {
        public Rejet {
            Objects.requireNonNull(code, "code");
            Objects.requireNonNull(message, "message");
        }
    }
}
