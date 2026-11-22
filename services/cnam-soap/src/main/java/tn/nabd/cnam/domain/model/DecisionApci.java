package tn.nabd.cnam.domain.model;

import java.time.LocalDate;
import java.util.Objects;

/**
 * Décision du médecin conseil sur une demande d'admission en APCI. Seule une décision ACCORDEE, pendant sa durée de
 * validité, ouvre droit à la prise en charge à 100 % hors plafond.
 */
public record DecisionApci(
        String numeroDecision,
        int codeApci,
        String libelle,
        String diagnosticCim10,
        LocalDate dateDebut,
        int dureeMois,
        StatutDecisionApci statut,
        String codeMedecinTraitant) {

    public DecisionApci {
        Objects.requireNonNull(numeroDecision, "numeroDecision");
        Objects.requireNonNull(libelle, "libelle");
        Objects.requireNonNull(diagnosticCim10, "diagnosticCim10");
        Objects.requireNonNull(dateDebut, "dateDebut");
        Objects.requireNonNull(statut, "statut");
        Objects.requireNonNull(codeMedecinTraitant, "codeMedecinTraitant");
        if (dureeMois <= 0) {
            throw new IllegalArgumentException("dureeMois must be positive: " + dureeMois);
        }
    }

    /** Premier jour où la décision ne couvre plus les soins. */
    public LocalDate dateFin() {
        return dateDebut.plusMonths(dureeMois);
    }

    /** ACCORDEE et {@code dateDebut ≤ date < dateDebut + dureeMois}. */
    public boolean activeLe(LocalDate date) {
        return statut == StatutDecisionApci.ACCORDEE && !date.isBefore(dateDebut) && date.isBefore(dateFin());
    }
}
