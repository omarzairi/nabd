package tn.nabd.cnam.domain.model;

import java.util.Objects;

/**
 * Médicament de la liste V/E/I (colonnes CODE_PCT, NOM_COMMERCIAL, PRIX_PUBLIC, TARIF_REFERENCE, CATEGORIE, DCI, AP).
 * Le remboursement se calcule sur le tarif de référence (générique le moins cher), pas sur le prix public.
 */
public record Medicament(
        String codePct,
        String nomCommercial,
        String dci,
        String codeAtc,
        CategorieMedicament categorie,
        long prixPublic,
        long tarifReference,
        boolean accordPrealableRequis) {

    public Medicament {
        Objects.requireNonNull(codePct, "codePct");
        Objects.requireNonNull(nomCommercial, "nomCommercial");
        Objects.requireNonNull(dci, "dci");
        Objects.requireNonNull(categorie, "categorie");
    }
}
