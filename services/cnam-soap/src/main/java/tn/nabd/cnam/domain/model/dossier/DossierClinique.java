package tn.nabd.cnam.domain.model.dossier;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import tn.nabd.cnam.domain.model.SeveriteAllergie;
import tn.nabd.cnam.domain.model.Sexe;

/**
 * Clinical summary held by the certified patient record (DPI) for one insured: identity, history, allergies and
 * prescription lines. Medicine details are resolved from the V/E/I list when the record is consulted.
 */
public record DossierClinique(
        String identifiantUnique,
        Identite identite,
        String groupeSanguin,
        List<Antecedent> antecedents,
        List<Allergie> allergies,
        List<LignePrescription> prescriptions,
        OffsetDateTime dateMiseAJour) {

    public DossierClinique {
        Objects.requireNonNull(identifiantUnique, "identifiantUnique");
        Objects.requireNonNull(identite, "identite");
        Objects.requireNonNull(dateMiseAJour, "dateMiseAJour");
        antecedents = List.copyOf(antecedents);
        allergies = List.copyOf(allergies);
        prescriptions = List.copyOf(prescriptions);
    }

    public record Identite(String nom, String prenom, LocalDate dateNaissance, Sexe sexe) {
        public Identite {
            Objects.requireNonNull(nom, "nom");
            Objects.requireNonNull(prenom, "prenom");
            Objects.requireNonNull(dateNaissance, "dateNaissance");
            Objects.requireNonNull(sexe, "sexe");
        }
    }

    /** Antécédent / diagnostic CIM-10 ; {@code apci} = fonde une APCI accordée. */
    public record Antecedent(String codeCim10, String libelle, LocalDate dateDebut, boolean actif, boolean apci) {
        public Antecedent {
            Objects.requireNonNull(codeCim10, "codeCim10");
            Objects.requireNonNull(libelle, "libelle");
        }
    }

    public record Allergie(String substance, String reaction, SeveriteAllergie severite) {
        public Allergie {
            Objects.requireNonNull(substance, "substance");
            Objects.requireNonNull(severite, "severite");
        }
    }

    /** One prescription line; it is a current treatment while active and not past {@code validiteFin}. */
    public record LignePrescription(
            UUID prescriptionId,
            int numeroLigne,
            String codePct,
            String posologie,
            LocalDate dateDebut,
            LocalDate validiteFin,
            boolean active) {

        public LignePrescription {
            Objects.requireNonNull(prescriptionId, "prescriptionId");
            Objects.requireNonNull(codePct, "codePct");
            Objects.requireNonNull(posologie, "posologie");
            Objects.requireNonNull(dateDebut, "dateDebut");
            Objects.requireNonNull(validiteFin, "validiteFin");
        }

        public boolean enCoursLe(LocalDate date) {
            return active && !date.isBefore(dateDebut) && !date.isAfter(validiteFin);
        }
    }
}
