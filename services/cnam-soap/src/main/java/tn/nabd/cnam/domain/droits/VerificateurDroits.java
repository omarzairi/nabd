package tn.nabd.cnam.domain.droits;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.Year;
import java.util.Objects;
import tn.nabd.cnam.domain.CnamBusinessException;
import tn.nabd.cnam.domain.CodeErreur;
import tn.nabd.cnam.domain.model.Assure;
import tn.nabd.cnam.domain.model.Beneficiaire;
import tn.nabd.cnam.domain.model.EtatPlafond;
import tn.nabd.cnam.domain.model.Prestataire;
import tn.nabd.cnam.domain.model.Qualite;
import tn.nabd.cnam.domain.model.TypePrestation;
import tn.nabd.cnam.domain.referentiel.Referentiel;

/**
 * Rights check of a beneficiary at the care date, mirroring the controls of art. 34 of the 2020 doctors' convention:
 * the querying provider is contracted, the beneficiary exists, the care card is valid; then rights, filière,
 * family doctor, annual ceiling, active APCI and the applicable rate are reported. Closed rights are reported, never
 * raised (an emergency is never refused).
 */
public final class VerificateurDroits {

    private final Referentiel referentiel;

    public VerificateurDroits(Referentiel referentiel) {
        this.referentiel = Objects.requireNonNull(referentiel, "referentiel");
    }

    /**
     * @param plafond ceiling state of the exercise of {@code dateSoins}; {@code null} when the filière has no ceiling
     * @throws CnamBusinessException PRESTATAIRE_NON_CONVENTIONNE, ASSURE_INCONNU (unknown beneficiary), CARTE_EXPIREE
     */
    public DroitsAssurance verifier(Assure assure, Beneficiaire beneficiaire, LocalDate dateSoins,
                                    String codeConventionnel, TypePrestation typePrestation, EtatPlafond plafond,
                                    OffsetDateTime maintenant) {
        String identifiant = assure.identifiantUnique();
        if (referentiel.prestataire(codeConventionnel).filter(Prestataire::conventionne).isEmpty()) {
            throw new CnamBusinessException(CodeErreur.PRESTATAIRE_NON_CONVENTIONNE,
                    "Le prestataire " + codeConventionnel + " n'est pas conventionné par la CNAM.", identifiant);
        }
        if (!beneficiaire.rangCoherent()
                || (beneficiaire.qualite() != Qualite.ASSURE_SOCIAL && assure.ayantsDroit() == 0)) {
            throw new CnamBusinessException(CodeErreur.ASSURE_INCONNU,
                    "Aucun bénéficiaire de qualité " + beneficiaire.qualite() + " et de rang " + beneficiaire.rang()
                            + " n'est rattaché à l'assuré " + identifiant + ".", identifiant);
        }
        if (!assure.carteSoins().valideLe(dateSoins)) {
            throw new CnamBusinessException(CodeErreur.CARTE_EXPIREE,
                    "La carte de soins " + assure.carteSoins().numero() + " de l'assuré " + identifiant
                            + " a expiré le " + assure.carteSoins().dateValidite() + " (soins du " + dateSoins + ").",
                    identifiant);
        }
        boolean plafonnee = referentiel.soumisAuPlafond(assure.filiere());
        if (plafonnee && plafond == null) {
            throw new IllegalArgumentException("ceiling state required for filière " + assure.filiere());
        }
        return new DroitsAssurance(
                identifiant,
                beneficiaire,
                assure.droitsOuverts(),
                assure.motifFermeture(),
                assure.caisseAffiliation(),
                assure.filiere(),
                assure.codeMedecinFamille(),
                assure.carteSoins(),
                Year.of(dateSoins.getYear()),
                plafonnee ? plafond : null,
                assure.apciActivesLe(dateSoins),
                typePrestation,
                referentiel.taux(typePrestation),
                !plafonnee || referentiel.horsPlafondParNature(typePrestation),
                maintenant);
    }
}
