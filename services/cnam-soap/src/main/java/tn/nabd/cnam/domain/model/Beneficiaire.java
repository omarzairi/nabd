package tn.nabd.cnam.domain.model;

import java.util.Objects;

/**
 * Bénéficiaire désigné par sa qualité et son rang : 0 pour l'assuré social et le conjoint, rang de l'enfant (≥ 1),
 * ascendant père = 1, mère = 2 (formulaire APCI de la CNAM).
 */
public record Beneficiaire(Qualite qualite, int rang) {

    public static final Beneficiaire ASSURE = new Beneficiaire(Qualite.ASSURE_SOCIAL, 0);

    public Beneficiaire {
        Objects.requireNonNull(qualite, "qualite");
    }

    /** Rang compatible avec la qualité selon le codage du formulaire CNAM. */
    public boolean rangCoherent() {
        return switch (qualite) {
            case ASSURE_SOCIAL, CONJOINT -> rang == 0;
            case ENFANT -> rang >= 1;
            case ASCENDANT -> rang == 1 || rang == 2;
        };
    }
}
