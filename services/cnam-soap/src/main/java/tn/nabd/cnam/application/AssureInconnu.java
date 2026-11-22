package tn.nabd.cnam.application;

import tn.nabd.cnam.domain.CnamBusinessException;
import tn.nabd.cnam.domain.CodeErreur;

/** Factory of the ASSURE_INCONNU business fault. */
final class AssureInconnu {

    private AssureInconnu() {
    }

    static CnamBusinessException pour(String identifiantUnique) {
        return new CnamBusinessException(CodeErreur.ASSURE_INCONNU,
                "Aucun assuré social ne correspond à l'identifiant unique " + identifiantUnique + ".", identifiantUnique);
    }
}
