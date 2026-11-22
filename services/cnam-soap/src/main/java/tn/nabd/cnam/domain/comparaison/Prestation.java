package tn.nabd.cnam.domain.comparaison;

import java.math.BigDecimal;
import java.util.Objects;
import tn.nabd.cnam.domain.RequeteInvalideException;
import tn.nabd.cnam.domain.model.LettreCle;
import tn.nabd.cnam.domain.model.TypePrestation;

/**
 * Prestation to simulate: either an act ({@code lettreCle} + {@code coefficient}) or a medicine ({@code codePct} +
 * {@code quantite}).
 */
public record Prestation(
        String libelle,
        TypePrestation typePrestation,
        LettreCle lettreCle,
        BigDecimal coefficient,
        String codePct,
        Integer quantite,
        long montantFacture,
        boolean lieApci) {

    public Prestation {
        Objects.requireNonNull(typePrestation, "typePrestation");
        boolean acte = lettreCle != null && coefficient != null;
        boolean medicament = codePct != null && quantite != null;
        if (acte == medicament) {
            throw new RequeteInvalideException(
                    "Une prestation est soit un acte (lettre-clé et coefficient), soit un médicament (CODE_PCT et quantité).");
        }
        if (acte && typePrestation.estMedicament()) {
            throw new RequeteInvalideException("Un acte coté en lettre-clé ne peut pas être de type " + typePrestation + ".");
        }
        if (montantFacture < 0 || (medicament && quantite <= 0) || (acte && coefficient.signum() <= 0)) {
            throw new RequeteInvalideException("Montant, quantité et coefficient doivent être positifs.");
        }
    }

    public static Prestation acte(String libelle, TypePrestation type, LettreCle lettre, BigDecimal coefficient,
                                  long montantFacture, boolean lieApci) {
        return new Prestation(libelle, type, lettre, coefficient, null, null, montantFacture, lieApci);
    }

    public static Prestation medicament(String libelle, TypePrestation type, String codePct, int quantite,
                                        long montantFacture, boolean lieApci) {
        return new Prestation(libelle, type, null, null, codePct, quantite, montantFacture, lieApci);
    }

    public boolean estMedicament() {
        return codePct != null;
    }
}
