package tn.nabd.cnam.domain.comparaison;

import java.util.Objects;
import tn.nabd.cnam.domain.model.Filiere;
import tn.nabd.cnam.domain.model.ResultatComparaison;
import tn.nabd.cnam.domain.model.TypePrestation;

/**
 * Side-by-side guarantees of two prestations for the same insured.
 *
 * @param ecartPartCnam     garantieA.partCnam − garantieB.partCnam
 * @param ecartResteACharge garantieA.resteACharge − garantieB.resteACharge
 * @param plusAvantageuse   the prestation leaving the lower amount to the insured
 */
public record Comparaison(
        String identifiantUnique,
        Filiere filiere,
        Garantie garantieA,
        Garantie garantieB,
        long ecartPartCnam,
        long ecartResteACharge,
        ResultatComparaison plusAvantageuse) {

    /** Guarantee computed for one prestation. Invariant : partCnam + resteACharge = montantFacture. */
    public record Garantie(
            String libelle,
            TypePrestation typePrestation,
            long montantFacture,
            int tauxApplicable,
            long baseRemboursement,
            long partCnam,
            long resteACharge,
            boolean horsPlafond,
            boolean plafonneParReliquat) {

        public Garantie {
            Objects.requireNonNull(typePrestation, "typePrestation");
            if (partCnam + resteACharge != montantFacture) {
                throw new IllegalArgumentException("partCNAM + resteACharge != montantFacture");
            }
        }
    }
}
