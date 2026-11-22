package tn.nabd.cnam.domain.model;

/**
 * Catégorie de prestation, qui détermine le taux de prise en charge (Décret 2007-1367, art. 13). Les taux eux-mêmes
 * sont dans le référentiel (configurable), pas ici.
 */
public enum TypePrestation {
    CONSULTATION,
    ACTE_MEDICAL,
    PARAMEDICAL,
    RADIOLOGIE,
    BIOLOGIE,
    DENTAIRE,
    MEDICAMENT_V,
    MEDICAMENT_E,
    MEDICAMENT_I,
    TRANSPORT_SANITAIRE;

    public boolean estMedicament() {
        return this == MEDICAMENT_V || this == MEDICAMENT_E || this == MEDICAMENT_I;
    }
}
