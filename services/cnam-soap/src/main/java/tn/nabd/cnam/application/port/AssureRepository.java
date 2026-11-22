package tn.nabd.cnam.application.port;

import java.util.Optional;
import tn.nabd.cnam.domain.model.Assure;

/** Outbound port: the insured register. */
public interface AssureRepository {

    Optional<Assure> trouver(String identifiantUnique);

    /**
     * Same as {@link #trouver(String)}, and locks the insured until the end of the current transaction so that two
     * care sheets of the same insured are liquidated one after the other (annual ceiling consistency).
     */
    Optional<Assure> verrouiller(String identifiantUnique);
}
