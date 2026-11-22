package tn.nabd.cnam.domain.model.historique;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import tn.nabd.cnam.domain.CodeErreur;
import tn.nabd.cnam.domain.model.LettreCle;
import tn.nabd.cnam.domain.model.ModePaiement;
import tn.nabd.cnam.domain.model.StatutFeuille;
import tn.nabd.cnam.domain.model.TypePrestation;

/** A liquidated care sheet as archived in the insured's history, with the acts it carried. */
public record BulletinArchive(
        String identifiantUnique,
        ModePaiement modePaiement,
        BulletinResume resume,
        List<ActeHistorique> actes) {

    public BulletinArchive {
        Objects.requireNonNull(identifiantUnique, "identifiantUnique");
        Objects.requireNonNull(modePaiement, "modePaiement");
        Objects.requireNonNull(resume, "resume");
        actes = List.copyOf(actes);
    }

    /** Résumé d'un bulletin liquidé (XSD BulletinResume). Invariant : montantTotal = partCnam + ticketModerateur. */
    public record BulletinResume(
            String numeroBs,
            LocalDate dateSoins,
            LocalDate dateDepot,
            String codeConventionnelPrestataire,
            long montantTotal,
            long partCnam,
            long ticketModerateur,
            boolean horsPlafond,
            StatutFeuille statut,
            CodeErreur motifRejet) {

        public BulletinResume {
            Objects.requireNonNull(numeroBs, "numeroBs");
            Objects.requireNonNull(statut, "statut");
            if (montantTotal != partCnam + ticketModerateur) {
                throw new IllegalArgumentException(numeroBs + ": montantTotal != partCNAM + ticketModerateur");
            }
        }
    }

    /** Acte inscrit à l'historique (XSD ActeHistorique). */
    public record ActeHistorique(
            LocalDate dateActe,
            String codeActe,
            String libelle,
            TypePrestation typePrestation,
            LettreCle lettreCle,
            BigDecimal coefficient,
            String codeConventionnelPrestataire,
            String diagnosticCim10,
            String numeroBs) {
    }
}
