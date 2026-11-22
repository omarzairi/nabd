package tn.nabd.cnam.domain.model;

/**
 * Statut d'une feuille de soins : ACCEPTEE (liquidée), REJETEE (motif de rejet), A_REGULARISER (urgence dispensée
 * alors que les droits n'étaient pas valides : prise en charge suspendue jusqu'à régularisation).
 */
public enum StatutFeuille {
    ACCEPTEE,
    REJETEE,
    A_REGULARISER
}
