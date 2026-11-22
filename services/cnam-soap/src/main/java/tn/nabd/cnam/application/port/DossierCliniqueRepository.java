package tn.nabd.cnam.application.port;

import java.util.Optional;
import tn.nabd.cnam.domain.model.dossier.DossierClinique;

/** Outbound port: the certified patient record (DPI) clinical summary. */
public interface DossierCliniqueRepository {

    Optional<DossierClinique> dossierDe(String identifiantUnique);
}
