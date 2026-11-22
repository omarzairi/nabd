package tn.nabd.cnam.domain.comparaison;

import java.time.LocalDate;
import java.util.Objects;
import tn.nabd.cnam.domain.CnamBusinessException;
import tn.nabd.cnam.domain.CodeErreur;
import tn.nabd.cnam.domain.comparaison.Comparaison.Garantie;
import tn.nabd.cnam.domain.model.Assure;
import tn.nabd.cnam.domain.model.EtatPlafond;
import tn.nabd.cnam.domain.model.LettreCle;
import tn.nabd.cnam.domain.model.Medicament;
import tn.nabd.cnam.domain.model.Montants;
import tn.nabd.cnam.domain.model.ResultatComparaison;
import tn.nabd.cnam.domain.model.TypePrestation;
import tn.nabd.cnam.domain.liquidation.TarifConventionnel;
import tn.nabd.cnam.domain.referentiel.Referentiel;

/**
 * Simulates the guarantees of two prestations for one insured with the liquidation rules (rate, conventional base,
 * APCI 100 % hors plafond, cap at the remaining annual ceiling), each prestation on its own, without any effect on the
 * ceiling.
 */
public final class Comparateur {

    private final Referentiel referentiel;
    private final TarifConventionnel tarifConventionnel;

    public Comparateur(Referentiel referentiel) {
        this.referentiel = Objects.requireNonNull(referentiel, "referentiel");
        this.tarifConventionnel = new TarifConventionnel(referentiel);
    }

    /**
     * @param plafond ceiling state of the current exercise; {@code null} when the filière has no ceiling
     * @throws CnamBusinessException MEDICAMENT_NON_REMBOURSABLE
     */
    public Comparaison comparer(Assure assure, EtatPlafond plafond, LocalDate date, Prestation a, Prestation b) {
        Garantie garantieA = garantie(assure, plafond, date, a);
        Garantie garantieB = garantie(assure, plafond, date, b);
        long ecartReste = garantieA.resteACharge() - garantieB.resteACharge();
        ResultatComparaison meilleure = ecartReste < 0 ? ResultatComparaison.A
                : ecartReste > 0 ? ResultatComparaison.B : ResultatComparaison.EQUIVALENTES;
        return new Comparaison(assure.identifiantUnique(), assure.filiere(), garantieA, garantieB,
                garantieA.partCnam() - garantieB.partCnam(), ecartReste, meilleure);
    }

    private Garantie garantie(Assure assure, EtatPlafond plafond, LocalDate date, Prestation prestation) {
        boolean plafonnee = referentiel.soumisAuPlafond(assure.filiere());
        if (plafonnee && plafond == null) {
            throw new IllegalArgumentException("ceiling state required for filière " + assure.filiere());
        }
        boolean couvertApci = prestation.lieApci() && !assure.apciActivesLe(date).isEmpty();
        TypePrestation type;
        long base;
        if (prestation.estMedicament()) {
            Medicament medicament = referentiel.medicament(prestation.codePct())
                    .filter(m -> m.categorie().typePrestation().isPresent())
                    .orElseThrow(() -> new CnamBusinessException(CodeErreur.MEDICAMENT_NON_REMBOURSABLE,
                            "Le médicament " + prestation.codePct() + " n'est pas remboursable par le régime de base.",
                            assure.identifiantUnique()));
            type = medicament.categorie().typePrestation().orElseThrow();
            base = Math.multiplyExact(medicament.tarifReference(), (long) prestation.quantite());
        } else {
            type = prestation.typePrestation();
            // A flat-fee act carries no catalogue code here: the billed flat fee is its tariff.
            base = prestation.lettreCle() == LettreCle.FORFAIT
                    ? prestation.montantFacture()
                    : tarifConventionnel.tarif(prestation.lettreCle(), prestation.coefficient(), "simulé");
        }
        base = Math.min(base, prestation.montantFacture());
        int taux = couvertApci ? referentiel.tauxApci() : referentiel.taux(type);
        boolean horsPlafond = !plafonnee || couvertApci || referentiel.horsPlafondParNature(type);
        long theorique = Montants.pourcentage(base, taux);
        long part = horsPlafond ? theorique : Math.min(theorique, plafond.reliquat());
        return new Garantie(prestation.libelle(), type, prestation.montantFacture(), taux, base, part,
                prestation.montantFacture() - part, horsPlafond, part < theorique);
    }
}
