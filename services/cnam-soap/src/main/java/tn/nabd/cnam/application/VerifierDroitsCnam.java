package tn.nabd.cnam.application;

import java.time.Clock;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tn.nabd.cnam.application.port.AssureRepository;
import tn.nabd.cnam.application.port.ReferentielRepository;
import tn.nabd.cnam.domain.droits.DroitsAssurance;
import tn.nabd.cnam.domain.droits.VerificateurDroits;
import tn.nabd.cnam.domain.model.Assure;
import tn.nabd.cnam.domain.model.Beneficiaire;
import tn.nabd.cnam.domain.model.TypePrestation;

/** Use case {@code verifierDroitsCNAM}: rights of a beneficiary at the care date. */
@Service
public class VerifierDroitsCnam {

    private final AssureRepository assures;
    private final ReferentielRepository referentiels;
    private final Plafonds plafonds;
    private final Clock clock;

    public VerifierDroitsCnam(AssureRepository assures, ReferentielRepository referentiels, Plafonds plafonds,
                              Clock clock) {
        this.assures = assures;
        this.referentiels = referentiels;
        this.plafonds = plafonds;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public DroitsAssurance executer(String identifiantUnique, Beneficiaire beneficiaire, LocalDate dateSoins,
                                    String codeConventionnel, TypePrestation typePrestation) {
        Assure assure = assures.trouver(identifiantUnique).orElseThrow(() -> AssureInconnu.pour(identifiantUnique));
        return new VerificateurDroits(referentiels.referentiel()).verifier(assure, beneficiaire, dateSoins,
                codeConventionnel, typePrestation, plafonds.etat(assure, dateSoins.getYear()),
                OffsetDateTime.now(clock).truncatedTo(ChronoUnit.SECONDS));
    }
}
