package tn.nabd.cnam.domain.model;

/**
 * Filière de soins choisie pour l'année (Décret 2007-1367, art. 4) : PUBLIQUE (carte bleue), PRIVEE (carte jaune,
 * médecin de famille obligatoire, tiers payant), REMBOURSEMENT (carte verte, l'assuré avance les frais).
 */
public enum Filiere {
    PUBLIQUE,
    PRIVEE,
    REMBOURSEMENT
}
