package tn.nabd.cnam.domain.model;

/**
 * Plafond annuel des soins ambulatoires d'un exercice (filières PRIVEE et REMBOURSEMENT).
 * Invariant : reliquat = plafond − consommé, jamais négatif.
 */
public record EtatPlafond(int exercice, long plafondAnnuel, long montantConsomme) {

    public EtatPlafond {
        if (plafondAnnuel < 0 || montantConsomme < 0) {
            throw new IllegalArgumentException("negative ceiling amounts");
        }
    }

    public long reliquat() {
        return Math.max(0, plafondAnnuel - montantConsomme);
    }
}
