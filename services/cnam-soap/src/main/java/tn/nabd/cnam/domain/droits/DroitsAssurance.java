package tn.nabd.cnam.domain.droits;

import java.time.OffsetDateTime;
import java.time.Year;
import java.util.List;
import tn.nabd.cnam.domain.model.Beneficiaire;
import tn.nabd.cnam.domain.model.CaisseAffiliation;
import tn.nabd.cnam.domain.model.CarteSoins;
import tn.nabd.cnam.domain.model.DecisionApci;
import tn.nabd.cnam.domain.model.EtatPlafond;
import tn.nabd.cnam.domain.model.Filiere;
import tn.nabd.cnam.domain.model.MotifFermeture;
import tn.nabd.cnam.domain.model.TypePrestation;

/**
 * Situation of a beneficiary's rights at the care date. Closed rights are a normal answer ({@code droitsOuverts =
 * false} + {@code motifFermeture}), not a fault: the caller decides (an emergency is never refused).
 *
 * @param plafond        annual ceiling of the care exercise, {@code null} for the PUBLIQUE filière
 * @param tauxApplicable common-law rate of the requested prestation type (APCI care is always 100 %)
 * @param horsPlafond    {@code true} when this prestation type is not imputed on the annual ceiling
 */
public record DroitsAssurance(
        String identifiantUnique,
        Beneficiaire beneficiaire,
        boolean droitsOuverts,
        MotifFermeture motifFermeture,
        CaisseAffiliation caisseAffiliation,
        Filiere filiere,
        String codeMedecinFamille,
        CarteSoins carteSoins,
        Year exerciceAnnuel,
        EtatPlafond plafond,
        List<DecisionApci> apciActives,
        TypePrestation typePrestation,
        int tauxApplicable,
        boolean horsPlafond,
        OffsetDateTime dateVerification) {

    public DroitsAssurance {
        apciActives = List.copyOf(apciActives);
    }
}
