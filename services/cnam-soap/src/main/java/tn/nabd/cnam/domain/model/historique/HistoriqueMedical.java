package tn.nabd.cnam.domain.model.historique;

import java.time.LocalDate;
import java.time.Year;
import java.util.List;
import tn.nabd.cnam.domain.model.Certification;
import tn.nabd.cnam.domain.model.DecisionApci;
import tn.nabd.cnam.domain.model.EtatPlafond;
import tn.nabd.cnam.domain.model.dossier.DossierClinique.Antecedent;
import tn.nabd.cnam.domain.model.historique.BulletinArchive.ActeHistorique;
import tn.nabd.cnam.domain.model.historique.BulletinArchive.BulletinResume;

/**
 * Certified medical history of an insured over a period (bounds included): acts, ICD-10 diagnoses, care sheets,
 * APCI decisions and the consumption of the annual ceiling of the exercise of {@code dateFin}.
 *
 * @param consommationPlafond {@code null} for a filière without annual ceiling
 */
public record HistoriqueMedical(
        String identifiantUnique,
        LocalDate dateDebut,
        LocalDate dateFin,
        List<ActeHistorique> actes,
        List<Antecedent> diagnostics,
        List<BulletinResume> bulletins,
        List<DecisionApci> decisionsApci,
        Year exerciceAnnuel,
        EtatPlafond consommationPlafond,
        Certification certification) {

    public HistoriqueMedical {
        actes = List.copyOf(actes);
        diagnostics = List.copyOf(diagnostics);
        bulletins = List.copyOf(bulletins);
        decisionsApci = List.copyOf(decisionsApci);
    }
}
