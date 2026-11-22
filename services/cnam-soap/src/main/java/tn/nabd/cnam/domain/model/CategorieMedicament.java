package tn.nabd.cnam.domain.model;

import java.util.Optional;

/**
 * Classe du médicament dans la liste V/E/I de la CNAM : V = Vital, E = Essentiel, I = Intermédiaire ;
 * NON_REMBOURSABLE = hors régime de base.
 */
public enum CategorieMedicament {
    V,
    E,
    I,
    NON_REMBOURSABLE;

    /** Type de prestation portant le taux de la catégorie ; vide pour un médicament non remboursable. */
    public Optional<TypePrestation> typePrestation() {
        return switch (this) {
            case V -> Optional.of(TypePrestation.MEDICAMENT_V);
            case E -> Optional.of(TypePrestation.MEDICAMENT_E);
            case I -> Optional.of(TypePrestation.MEDICAMENT_I);
            case NON_REMBOURSABLE -> Optional.empty();
        };
    }
}
