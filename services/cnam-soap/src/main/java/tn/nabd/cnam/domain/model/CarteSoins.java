package tn.nabd.cnam.domain.model;

import java.time.LocalDate;
import java.util.Objects;

/** Support d'accès aux soins (convention médecins 2020, art. 33-34) ; {@code dateValidite} = dernier jour valide. */
public record CarteSoins(String numero, CouleurCarte couleur, LocalDate dateValidite) {

    public CarteSoins {
        Objects.requireNonNull(numero, "numero");
        Objects.requireNonNull(couleur, "couleur");
        Objects.requireNonNull(dateValidite, "dateValidite");
    }

    public boolean valideLe(LocalDate date) {
        return !date.isAfter(dateValidite);
    }
}
