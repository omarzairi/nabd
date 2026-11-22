package tn.nabd.cnam.application.port;

import tn.nabd.cnam.domain.referentiel.Referentiel;

/** Outbound port: the CNAM reference tables (rates, ceilings, key letters, acts, medicines, providers). */
public interface ReferentielRepository {

    Referentiel referentiel();
}
