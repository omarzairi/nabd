package tn.nabd.cnam.domain.model;

/**
 * TIERS_PAYANT : la CNAM règle le prestataire (note d'honoraires sous 90 jours) ; REMBOURSEMENT : l'assuré avance les
 * frais et dépose son bulletin sous 60 jours.
 */
public enum ModePaiement {
    TIERS_PAYANT,
    REMBOURSEMENT
}
