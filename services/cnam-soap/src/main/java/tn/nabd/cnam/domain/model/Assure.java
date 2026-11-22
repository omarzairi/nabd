package tn.nabd.cnam.domain.model;

import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import java.util.Optional;

/**
 * Assuré social connu de la CNAM, avec ses droits, sa filière, sa carte de soins et ses décisions APCI.
 * {@code ayantsDroit} détermine le plafond annuel ; {@code codeMedecinFamille} est obligatoire en filière PRIVEE.
 */
public record Assure(
        String identifiantUnique,
        CaisseAffiliation caisseAffiliation,
        Filiere filiere,
        String codeMedecinFamille,
        boolean droitsOuverts,
        MotifFermeture motifFermeture,
        int ayantsDroit,
        CarteSoins carteSoins,
        List<DecisionApci> decisionsApci) {

    public Assure {
        Objects.requireNonNull(identifiantUnique, "identifiantUnique");
        Objects.requireNonNull(caisseAffiliation, "caisseAffiliation");
        Objects.requireNonNull(filiere, "filiere");
        Objects.requireNonNull(carteSoins, "carteSoins");
        decisionsApci = List.copyOf(decisionsApci);
        if (!droitsOuverts && motifFermeture == null) {
            motifFermeture = MotifFermeture.AUTRE;
        }
        if (droitsOuverts) {
            motifFermeture = null;
        }
    }

    /**
     * The beneficiary designated by qualité/rang can belong to this insured: coherent rank, and a dependant only when
     * the insured has dependants (the seed holds no per-dependant register).
     */
    public boolean beneficiaireConnu(Beneficiaire beneficiaire) {
        return beneficiaire.rangCoherent()
                && (beneficiaire.qualite() == Qualite.ASSURE_SOCIAL || ayantsDroit > 0);
    }

    public List<DecisionApci> apciActivesLe(LocalDate date) {
        return decisionsApci.stream().filter(decision -> decision.activeLe(date)).toList();
    }

    /**
     * APCI couvrant des soins à {@code date} : la décision référencée si un numéro est donné, sinon toute décision
     * active de l'assuré.
     */
    public Optional<DecisionApci> apciCouvrant(String numeroDecision, LocalDate date) {
        return decisionsApci.stream()
                .filter(decision -> numeroDecision == null || decision.numeroDecision().equals(numeroDecision))
                .filter(decision -> decision.activeLe(date))
                .findFirst();
    }
}
