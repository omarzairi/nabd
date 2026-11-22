package tn.nabd.cnam.application;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Optional;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tn.nabd.cnam.application.port.AssureRepository;
import tn.nabd.cnam.application.port.FeuilleDeSoinsRepository;
import tn.nabd.cnam.application.port.ReferentielRepository;
import tn.nabd.cnam.domain.CnamBusinessException;
import tn.nabd.cnam.domain.RequeteInvalideException;
import tn.nabd.cnam.domain.liquidation.FeuilleCertifiee;
import tn.nabd.cnam.domain.liquidation.FeuilleDeSoins;
import tn.nabd.cnam.domain.liquidation.Liquidateur;
import tn.nabd.cnam.domain.liquidation.Liquidation;
import tn.nabd.cnam.domain.model.Assure;
import tn.nabd.cnam.domain.model.DecisionApci;
import tn.nabd.cnam.domain.model.historique.BulletinArchive.ActeHistorique;
import tn.nabd.cnam.domain.referentiel.Referentiel;

/**
 * Use case {@code emettreFeuilleDeSoins}: liquidates a care sheet, books the ceiling imputation and issues the
 * certified sheet. <b>Idempotent Receiver</b> on {@code referenceEmetteur}: a replay returns the sheet already
 * issued, without a second imputation.
 */
@Service
public class EmettreFeuilleDeSoins {

    private final AssureRepository assures;
    private final FeuilleDeSoinsRepository feuilles;
    private final ReferentielRepository referentiels;
    private final Plafonds plafonds;
    private final Clock clock;

    public EmettreFeuilleDeSoins(AssureRepository assures, FeuilleDeSoinsRepository feuilles,
                                 ReferentielRepository referentiels, Plafonds plafonds, Clock clock) {
        this.assures = assures;
        this.feuilles = feuilles;
        this.referentiels = referentiels;
        this.plafonds = plafonds;
        this.clock = clock;
    }

    /**
     * @throws CnamBusinessException     ASSURE_INCONNU or the rejection reason of the liquidation
     * @throws RequeteInvalideException  the issuer reference was already used for another insured
     */
    @Transactional
    public FeuilleCertifiee executer(FeuilleDeSoins demande) {
        String identifiant = demande.identifiantUnique();
        // The lock serialises the sheets of one insured: ceiling imputations and replays never interleave.
        Assure assure = assures.verrouiller(identifiant).orElseThrow(() -> AssureInconnu.pour(identifiant));

        Optional<FeuilleCertifiee> dejaEmise = feuilles.parReferenceEmetteur(demande.referenceEmetteur());
        if (dejaEmise.isPresent()) {
            if (!dejaEmise.get().identifiantUnique().equals(identifiant)) {
                throw new RequeteInvalideException("La référence émetteur " + demande.referenceEmetteur()
                        + " a déjà été utilisée pour un autre assuré.");
            }
            return dejaEmise.get();
        }

        Referentiel referentiel = referentiels.referentiel();
        int exercice = demande.dateSoins().getYear();
        Liquidation liquidation = new Liquidateur(referentiel).liquider(demande, assure, plafonds.etat(assure, exercice));
        liquidation.motifRejet().ifPresent(rejet -> {
            throw new CnamBusinessException(rejet.code(), rejet.message(), identifiant);
        });

        OffsetDateTime maintenant = OffsetDateTime.now(clock).truncatedTo(ChronoUnit.SECONDS);
        String numero = FeuilleCertifiee.numero(maintenant.getYear(), feuilles.prochaineSequence());
        FeuilleCertifiee feuille = new FeuilleCertifiee(numero, demande.referenceEmetteur(), identifiant, maintenant,
                exercice, liquidation);
        feuilles.enregistrer(feuille, demande, actesArchives(demande, assure, numero, referentiel));
        return feuille;
    }

    /** Acts of the sheet as written to the history; APCI lines carry the diagnosis of the APCI decision. */
    private static List<ActeHistorique> actesArchives(FeuilleDeSoins demande, Assure assure, String numero,
                                                      Referentiel referentiel) {
        Optional<DecisionApci> apci = assure.apciCouvrant(demande.numeroDecisionApci(), demande.dateSoins());
        return demande.actes().stream().map(acte -> new ActeHistorique(
                demande.dateSoins(),
                acte.codeActe(),
                acte.libelle() != null ? acte.libelle()
                        : referentiel.acte(acte.codeActe()).map(a -> a.libelle()).orElse(acte.codeActe()),
                acte.typePrestation(),
                acte.lettreCle(),
                acte.coefficient(),
                demande.codeConventionnelPrestataire(),
                acte.lieApci() ? apci.map(DecisionApci::diagnosticCim10).orElse(null) : null,
                numero)).toList();
    }
}
