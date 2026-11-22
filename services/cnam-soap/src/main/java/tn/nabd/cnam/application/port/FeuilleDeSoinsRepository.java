package tn.nabd.cnam.application.port;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import tn.nabd.cnam.domain.liquidation.FeuilleCertifiee;
import tn.nabd.cnam.domain.liquidation.FeuilleDeSoins;
import tn.nabd.cnam.domain.model.historique.BulletinArchive;
import tn.nabd.cnam.domain.model.historique.BulletinArchive.ActeHistorique;

/** Outbound port: issued care sheets and the care-sheet archive used by the history. */
public interface FeuilleDeSoinsRepository {

    Optional<FeuilleCertifiee> parReferenceEmetteur(String referenceEmetteur);

    /** Next sheet sequence number (the first one is {@code cnam.nextCareSheetSequence} of the seed). */
    long prochaineSequence();

    /** Stores an issued sheet, the request it answers and the archive data of its acts. */
    void enregistrer(FeuilleCertifiee feuille, FeuilleDeSoins demande, List<ActeHistorique> actes);

    /** Archived sheets of an insured whose care date is within [debut, fin], oldest first. */
    List<BulletinArchive> parAssureEtPeriode(String identifiantUnique, LocalDate debut, LocalDate fin);
}
