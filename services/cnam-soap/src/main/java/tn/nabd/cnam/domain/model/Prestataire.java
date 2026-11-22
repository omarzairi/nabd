package tn.nabd.cnam.domain.model;

import java.util.Objects;

/** Prestataire de soins connu de la CNAM ; {@code specialite} est renseignée pour les médecins et paramédicaux. */
public record Prestataire(
        String codeConventionnel,
        TypePrestataire type,
        String nom,
        SecteurPrestataire secteur,
        String specialite,
        boolean conventionne) {

    public Prestataire {
        Objects.requireNonNull(codeConventionnel, "codeConventionnel");
        Objects.requireNonNull(type, "type");
        Objects.requireNonNull(nom, "nom");
        Objects.requireNonNull(secteur, "secteur");
    }
}
