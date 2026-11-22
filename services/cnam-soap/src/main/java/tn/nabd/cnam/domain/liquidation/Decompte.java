package tn.nabd.cnam.domain.liquidation;

import java.util.Objects;
import tn.nabd.cnam.domain.model.TypeLigne;
import tn.nabd.cnam.domain.model.TypePrestation;

/** Décompte d'une ligne. Invariant : partCnam + resteACharge = montantFacture. */
public record Decompte(
        TypeLigne typeLigne,
        String code,
        TypePrestation typePrestation,
        long montantFacture,
        long baseRemboursement,
        int tauxApplique,
        long partCnam,
        long resteACharge,
        boolean horsPlafond) {

    public Decompte {
        Objects.requireNonNull(typeLigne, "typeLigne");
        Objects.requireNonNull(code, "code");
        Objects.requireNonNull(typePrestation, "typePrestation");
        if (partCnam < 0 || resteACharge < 0 || partCnam + resteACharge != montantFacture) {
            throw new IllegalArgumentException(code + ": partCNAM + resteACharge != montantFacture");
        }
    }
}
