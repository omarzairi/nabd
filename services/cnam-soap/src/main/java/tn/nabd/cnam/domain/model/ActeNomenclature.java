package tn.nabd.cnam.domain.model;

import java.math.BigDecimal;
import java.util.Objects;

/** Acte du catalogue Nabd (codes internes, hypothèse) avec sa cotation et son tarif conventionnel en millimes. */
public record ActeNomenclature(
        String code,
        String libelle,
        TypePrestation typePrestation,
        LettreCle lettreCle,
        BigDecimal coefficient,
        long tarif) {

    public ActeNomenclature {
        Objects.requireNonNull(code, "code");
        Objects.requireNonNull(libelle, "libelle");
        Objects.requireNonNull(typePrestation, "typePrestation");
        Objects.requireNonNull(lettreCle, "lettreCle");
        Objects.requireNonNull(coefficient, "coefficient");
    }
}
