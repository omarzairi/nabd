package tn.nabd.cnam.domain.liquidation;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import tn.nabd.cnam.domain.RequeteInvalideException;
import tn.nabd.cnam.domain.model.Beneficiaire;
import tn.nabd.cnam.domain.model.LettreCle;
import tn.nabd.cnam.domain.model.ModePaiement;
import tn.nabd.cnam.domain.model.TypePrestation;

/**
 * Feuille de soins (bulletin) soumise à la CNAM. Lines are liquidated in sheet order: acts first, then medicines
 * (XSD sequence), which matters for the line-by-line ceiling imputation.
 *
 * @param referenceEmetteur  idempotency key chosen by the issuer (e.g. the Nabd intervention id)
 * @param numeroDecisionApci APCI decision the {@code lieApci} lines refer to, or {@code null}
 */
public record FeuilleDeSoins(
        String referenceEmetteur,
        String identifiantUnique,
        Beneficiaire beneficiaire,
        String codeConventionnelPrestataire,
        ModePaiement modePaiement,
        LocalDate dateSoins,
        LocalDate dateDepot,
        boolean urgence,
        boolean orienteParMedecinFamille,
        String numeroDecisionApci,
        List<LigneActe> actes,
        List<LigneMedicament> medicaments) {

    public FeuilleDeSoins {
        Objects.requireNonNull(referenceEmetteur, "referenceEmetteur");
        Objects.requireNonNull(identifiantUnique, "identifiantUnique");
        Objects.requireNonNull(beneficiaire, "beneficiaire");
        Objects.requireNonNull(codeConventionnelPrestataire, "codeConventionnelPrestataire");
        Objects.requireNonNull(modePaiement, "modePaiement");
        Objects.requireNonNull(dateSoins, "dateSoins");
        Objects.requireNonNull(dateDepot, "dateDepot");
        actes = actes == null ? List.of() : List.copyOf(actes);
        medicaments = medicaments == null ? List.of() : List.copyOf(medicaments);
        if (referenceEmetteur.isBlank()) {
            throw new RequeteInvalideException("La référence émetteur de la feuille de soins est vide.");
        }
        if (actes.isEmpty() && medicaments.isEmpty()) {
            throw new RequeteInvalideException("Une feuille de soins doit comporter au moins un acte ou un médicament.");
        }
        if (dateDepot.isBefore(dateSoins)) {
            throw new RequeteInvalideException("La date de dépôt " + dateDepot
                    + " est antérieure à la date des soins " + dateSoins + ".");
        }
    }

    /** Acte facturé : tarif conventionnel = coefficient × valeur de la lettre-clé. */
    public record LigneActe(
            String codeActe,
            String libelle,
            TypePrestation typePrestation,
            LettreCle lettreCle,
            BigDecimal coefficient,
            long montantHonoraires,
            boolean lieApci) {

        public LigneActe {
            Objects.requireNonNull(codeActe, "codeActe");
            Objects.requireNonNull(typePrestation, "typePrestation");
            Objects.requireNonNull(lettreCle, "lettreCle");
            Objects.requireNonNull(coefficient, "coefficient");
            if (typePrestation.estMedicament()) {
                throw new RequeteInvalideException("L'acte " + codeActe + " ne peut pas être de type " + typePrestation
                        + " : un médicament se déclare dans la liste des médicaments.");
            }
            if (coefficient.signum() <= 0) {
                throw new RequeteInvalideException("Le coefficient de l'acte " + codeActe + " doit être positif.");
            }
            if (montantHonoraires < 0) {
                throw new RequeteInvalideException("Les honoraires de l'acte " + codeActe + " sont négatifs.");
            }
        }
    }

    /** Médicament délivré, désigné par son CODE_PCT ; prix et catégorie viennent de la liste V/E/I. */
    public record LigneMedicament(
            String codePct,
            int quantite,
            boolean vignetteJointe,
            String referenceAccordPrealable,
            boolean lieApci) {

        public LigneMedicament {
            Objects.requireNonNull(codePct, "codePct");
            if (quantite <= 0) {
                throw new RequeteInvalideException("La quantité du médicament " + codePct + " doit être positive.");
            }
        }

        public boolean accordPrealableFourni() {
            return referenceAccordPrealable != null && !referenceAccordPrealable.isBlank();
        }
    }
}
