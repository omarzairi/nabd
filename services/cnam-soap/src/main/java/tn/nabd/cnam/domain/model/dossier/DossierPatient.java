package tn.nabd.cnam.domain.model.dossier;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import tn.nabd.cnam.domain.model.CategorieMedicament;
import tn.nabd.cnam.domain.model.Certification;
import tn.nabd.cnam.domain.model.DecisionApci;
import tn.nabd.cnam.domain.model.dossier.DossierClinique.Allergie;
import tn.nabd.cnam.domain.model.dossier.DossierClinique.Antecedent;
import tn.nabd.cnam.domain.model.dossier.DossierClinique.Identite;

/** Certified summary of the patient record (DPI): identity, history, allergies, current treatments and APCI. */
public record DossierPatient(
        String identifiantUnique,
        Identite identite,
        String groupeSanguin,
        List<Antecedent> antecedents,
        List<Allergie> allergies,
        List<Traitement> traitementsEnCours,
        List<DecisionApci> apci,
        OffsetDateTime dateMiseAJour,
        Certification certification) {

    public DossierPatient {
        antecedents = List.copyOf(antecedents);
        allergies = List.copyOf(allergies);
        traitementsEnCours = List.copyOf(traitementsEnCours);
        apci = List.copyOf(apci);
    }

    /** Current treatment, with the medicine resolved from the V/E/I list. */
    public record Traitement(
            String codePct,
            String nomCommercial,
            String dci,
            String codeAtc,
            CategorieMedicament categorie,
            String posologie,
            LocalDate dateDebut) {
    }
}
