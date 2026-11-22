package tn.nabd.cnam.domain;

/** Codes d'erreur métier portés par la faute SOAP (detail/cnamFault/codeErreur), cf. cnam.xsd. */
public enum CodeErreur {
    ASSURE_INCONNU,
    DROITS_FERMES,
    CARTE_EXPIREE,
    PLAFOND_ATTEINT,
    DELAI_DEPOT_DEPASSE,
    MEDECIN_FAMILLE_REQUIS,
    ACCORD_PREALABLE_REQUIS,
    PRESTATAIRE_NON_CONVENTIONNE,
    MEDICAMENT_NON_REMBOURSABLE
}
