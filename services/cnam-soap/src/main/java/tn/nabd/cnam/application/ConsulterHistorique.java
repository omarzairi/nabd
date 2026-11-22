package tn.nabd.cnam.application;

import java.time.Clock;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.Year;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tn.nabd.cnam.application.port.AssureRepository;
import tn.nabd.cnam.application.port.DossierCliniqueRepository;
import tn.nabd.cnam.application.port.FeuilleDeSoinsRepository;
import tn.nabd.cnam.application.port.SequenceCertification;
import tn.nabd.cnam.domain.RequeteInvalideException;
import tn.nabd.cnam.domain.model.Assure;
import tn.nabd.cnam.domain.model.Certification;
import tn.nabd.cnam.domain.model.DecisionApci;
import tn.nabd.cnam.domain.model.dossier.DossierClinique;
import tn.nabd.cnam.domain.model.dossier.DossierClinique.Antecedent;
import tn.nabd.cnam.domain.model.historique.BulletinArchive;
import tn.nabd.cnam.domain.model.historique.HistoriqueMedical;

/** Use case {@code consulterHistorique}: certified medical history of an insured over a period. */
@Service
public class ConsulterHistorique {

    static final DateTimeFormatter JOUR = DateTimeFormatter.ofPattern("yyyyMMdd");

    private final AssureRepository assures;
    private final FeuilleDeSoinsRepository feuilles;
    private final DossierCliniqueRepository dossiers;
    private final Plafonds plafonds;
    private final SequenceCertification certifications;
    private final Clock clock;

    public ConsulterHistorique(AssureRepository assures, FeuilleDeSoinsRepository feuilles,
                               DossierCliniqueRepository dossiers, Plafonds plafonds,
                               SequenceCertification certifications, Clock clock) {
        this.assures = assures;
        this.feuilles = feuilles;
        this.dossiers = dossiers;
        this.plafonds = plafonds;
        this.certifications = certifications;
        this.clock = clock;
    }

    /**
     * Bounds included. Diagnoses known at {@code dateFin} and APCI decisions started by then are reported.
     * Not read-only: numbering the certified extract consumes a sequence, which PostgreSQL refuses in a READ ONLY
     * transaction.
     */
    @Transactional
    public HistoriqueMedical executer(String identifiantUnique, LocalDate dateDebut, LocalDate dateFin) {
        if (dateDebut.isAfter(dateFin)) {
            throw new RequeteInvalideException("La date de début " + dateDebut + " est postérieure à la date de fin "
                    + dateFin + ".");
        }
        Assure assure = assures.trouver(identifiantUnique).orElseThrow(() -> AssureInconnu.pour(identifiantUnique));
        List<BulletinArchive> bulletins = feuilles.parAssureEtPeriode(identifiantUnique, dateDebut, dateFin);
        List<Antecedent> diagnostics = dossiers.dossierDe(identifiantUnique)
                .map(DossierClinique::antecedents).orElse(List.of()).stream()
                .filter(antecedent -> antecedent.dateDebut() != null && !antecedent.dateDebut().isAfter(dateFin))
                .toList();
        List<DecisionApci> decisions = assure.decisionsApci().stream()
                .filter(decision -> !decision.dateDebut().isAfter(dateFin))
                .toList();
        OffsetDateTime maintenant = OffsetDateTime.now(clock).truncatedTo(ChronoUnit.SECONDS);
        return new HistoriqueMedical(
                identifiantUnique,
                dateDebut,
                dateFin,
                bulletins.stream().flatMap(bulletin -> bulletin.actes().stream()).toList(),
                diagnostics,
                bulletins.stream().map(BulletinArchive::resume).toList(),
                decisions,
                Year.of(dateFin.getYear()),
                plafonds.etat(assure, dateFin.getYear()),
                certifier("HIST", identifiantUnique, maintenant, certifications));
    }

    static Certification certifier(String prefixe, String identifiantUnique, OffsetDateTime maintenant,
                                   SequenceCertification certifications) {
        String reference = String.format("%s-%s-%s-%04d", prefixe, identifiantUnique,
                maintenant.withOffsetSameInstant(ZoneOffset.UTC).toLocalDate().format(JOUR), certifications.suivant());
        return new Certification(Certification.CERTIFICATEUR, maintenant, reference);
    }
}
