package tn.nabd.cnam.application;

import org.springframework.stereotype.Component;
import tn.nabd.cnam.application.port.ConsommationPlafondRepository;
import tn.nabd.cnam.application.port.ReferentielRepository;
import tn.nabd.cnam.domain.model.Assure;
import tn.nabd.cnam.domain.model.EtatPlafond;
import tn.nabd.cnam.domain.referentiel.Referentiel;

/** Builds the annual-ceiling state of an insured for an exercise (none for a filière without ceiling). */
@Component
public class Plafonds {

    private final ReferentielRepository referentiels;
    private final ConsommationPlafondRepository consommations;

    public Plafonds(ReferentielRepository referentiels, ConsommationPlafondRepository consommations) {
        this.referentiels = referentiels;
        this.consommations = consommations;
    }

    /** @return the ceiling state, or {@code null} when the insured's filière is not subject to the annual ceiling */
    public EtatPlafond etat(Assure assure, int exercice) {
        Referentiel referentiel = referentiels.referentiel();
        if (!referentiel.soumisAuPlafond(assure.filiere())) {
            return null;
        }
        return new EtatPlafond(exercice, referentiel.plafondAnnuel(assure.ayantsDroit()),
                consommations.consomme(assure.identifiantUnique(), exercice));
    }
}
