package tn.nabd.cnam.application;

import java.time.Clock;
import java.time.LocalDate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tn.nabd.cnam.application.port.AssureRepository;
import tn.nabd.cnam.application.port.ReferentielRepository;
import tn.nabd.cnam.domain.comparaison.Comparaison;
import tn.nabd.cnam.domain.comparaison.Comparateur;
import tn.nabd.cnam.domain.comparaison.Prestation;
import tn.nabd.cnam.domain.model.Assure;

/**
 * Use case {@code comparerPrisesEnCharge}: simulates two prestations side by side with today's rights and remaining
 * ceiling, without any effect on the ceiling.
 */
@Service
public class ComparerPrisesEnCharge {

    private final AssureRepository assures;
    private final ReferentielRepository referentiels;
    private final Plafonds plafonds;
    private final Clock clock;

    public ComparerPrisesEnCharge(AssureRepository assures, ReferentielRepository referentiels, Plafonds plafonds,
                                  Clock clock) {
        this.assures = assures;
        this.referentiels = referentiels;
        this.plafonds = plafonds;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public Comparaison executer(String identifiantUnique, Prestation prestationA, Prestation prestationB) {
        Assure assure = assures.trouver(identifiantUnique).orElseThrow(() -> AssureInconnu.pour(identifiantUnique));
        LocalDate aujourdHui = LocalDate.now(clock);
        return new Comparateur(referentiels.referentiel()).comparer(assure,
                plafonds.etat(assure, aujourdHui.getYear()), aujourdHui, prestationA, prestationB);
    }
}
