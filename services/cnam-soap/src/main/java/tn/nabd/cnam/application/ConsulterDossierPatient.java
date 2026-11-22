package tn.nabd.cnam.application;

import java.time.Clock;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tn.nabd.cnam.application.port.AssureRepository;
import tn.nabd.cnam.application.port.DossierCliniqueRepository;
import tn.nabd.cnam.application.port.ReferentielRepository;
import tn.nabd.cnam.application.port.SequenceCertification;
import tn.nabd.cnam.domain.model.Assure;
import tn.nabd.cnam.domain.model.dossier.DossierClinique;
import tn.nabd.cnam.domain.model.dossier.DossierPatient;
import tn.nabd.cnam.domain.model.dossier.DossierPatient.Traitement;
import tn.nabd.cnam.domain.referentiel.Referentiel;

/** Use case {@code consulterDossierPatient}: certified summary of the patient record (DPI). */
@Service
public class ConsulterDossierPatient {

    private final AssureRepository assures;
    private final DossierCliniqueRepository dossiers;
    private final ReferentielRepository referentiels;
    private final SequenceCertification certifications;
    private final Clock clock;

    public ConsulterDossierPatient(AssureRepository assures, DossierCliniqueRepository dossiers,
                                   ReferentielRepository referentiels, SequenceCertification certifications,
                                   Clock clock) {
        this.assures = assures;
        this.dossiers = dossiers;
        this.referentiels = referentiels;
        this.certifications = certifications;
        this.clock = clock;
    }

    /** Not read-only: the certification reference consumes a sequence (refused by PostgreSQL in READ ONLY mode). */
    @Transactional
    public DossierPatient executer(String identifiantUnique) {
        Assure assure = assures.trouver(identifiantUnique).orElseThrow(() -> AssureInconnu.pour(identifiantUnique));
        DossierClinique dossier = dossiers.dossierDe(identifiantUnique)
                .orElseThrow(() -> AssureInconnu.pour(identifiantUnique));
        OffsetDateTime maintenant = OffsetDateTime.now(clock).truncatedTo(ChronoUnit.SECONDS);
        LocalDate aujourdHui = maintenant.toLocalDate();
        Referentiel referentiel = referentiels.referentiel();
        List<Traitement> traitements = dossier.prescriptions().stream()
                .filter(ligne -> ligne.enCoursLe(aujourdHui))
                .flatMap(ligne -> referentiel.medicament(ligne.codePct()).stream().map(medicament -> new Traitement(
                        medicament.codePct(),
                        medicament.nomCommercial(),
                        medicament.dci(),
                        medicament.codeAtc(),
                        medicament.categorie(),
                        ligne.posologie(),
                        ligne.dateDebut())))
                .toList();
        return new DossierPatient(
                identifiantUnique,
                dossier.identite(),
                dossier.groupeSanguin(),
                dossier.antecedents(),
                dossier.allergies(),
                traitements,
                assure.decisionsApci(),
                dossier.dateMiseAJour(),
                ConsulterHistorique.certifier("DPI", identifiantUnique, maintenant, certifications));
    }
}
