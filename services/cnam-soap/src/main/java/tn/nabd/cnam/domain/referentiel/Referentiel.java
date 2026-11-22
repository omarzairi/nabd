package tn.nabd.cnam.domain.referentiel;

import java.util.Comparator;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import tn.nabd.cnam.domain.model.ActeNomenclature;
import tn.nabd.cnam.domain.model.Filiere;
import tn.nabd.cnam.domain.model.LettreCle;
import tn.nabd.cnam.domain.model.Medicament;
import tn.nabd.cnam.domain.model.ModePaiement;
import tn.nabd.cnam.domain.model.Prestataire;
import tn.nabd.cnam.domain.model.TypePrestation;

/**
 * CNAM reference tables (rates, ceilings, deadlines, key letters, acts, APCI list, medicines, providers), loaded from
 * the shared seed. Every amount is in millimes. Immutable.
 *
 * @param taux                      rate in % per prestation type (Décret 2007-1367, art. 13)
 * @param tauxApci                  rate of any care linked to an active APCI (100 %)
 * @param typesHorsPlafond          prestation types never imputed on the annual ceiling (transport sanitaire)
 * @param filieresPlafonnees        filières subject to the annual ceiling (PRIVEE, REMBOURSEMENT)
 * @param plafonds                  annual ceiling by number of dependants (2024 scale)
 * @param delaiDepotRemboursement   deposit deadline in days for the reimbursement mode (60)
 * @param delaiTiersPayant          deadline in days for a tiers-payant note d'honoraires (90)
 * @param valeursLettres            key-letter values (FORFAIT has none)
 * @param tranchesKe                KE flat fees for coefficients 41–90
 * @param valeurKeAuDela90          value of one KE above coefficient 90
 * @param actes                     act catalogue by code
 * @param libellesApci              official labels of the 24 APCI
 * @param medicaments               V/E/I list by CODE_PCT
 * @param prestataires              known providers by code conventionnel
 */
public record Referentiel(
        Map<TypePrestation, Integer> taux,
        int tauxApci,
        Set<TypePrestation> typesHorsPlafond,
        Set<Filiere> filieresPlafonnees,
        List<TranchePlafond> plafonds,
        int delaiDepotRemboursement,
        int delaiTiersPayant,
        Map<LettreCle, Long> valeursLettres,
        List<TrancheKe> tranchesKe,
        long valeurKeAuDela90,
        Map<String, ActeNomenclature> actes,
        Map<Integer, String> libellesApci,
        Map<String, Medicament> medicaments,
        Map<String, Prestataire> prestataires) {

    public Referentiel {
        taux = Map.copyOf(new EnumMap<>(taux));
        if (!taux.keySet().containsAll(EnumSet.allOf(TypePrestation.class))) {
            throw new IllegalArgumentException("a rate is required for every prestation type: " + taux.keySet());
        }
        typesHorsPlafond = Set.copyOf(typesHorsPlafond);
        filieresPlafonnees = Set.copyOf(filieresPlafonnees);
        plafonds = plafonds.stream().sorted(Comparator.comparingInt(TranchePlafond::ayantsDroit)).toList();
        if (plafonds.isEmpty()) {
            throw new IllegalArgumentException("at least one annual ceiling is required");
        }
        valeursLettres = Map.copyOf(valeursLettres);
        tranchesKe = tranchesKe.stream().sorted(Comparator.comparingInt(TrancheKe::de)).toList();
        actes = Map.copyOf(actes);
        libellesApci = Map.copyOf(libellesApci);
        medicaments = Map.copyOf(medicaments);
        prestataires = Map.copyOf(prestataires);
    }

    public int taux(TypePrestation type) {
        return taux.get(type);
    }

    public boolean horsPlafondParNature(TypePrestation type) {
        return typesHorsPlafond.contains(type);
    }

    public boolean soumisAuPlafond(Filiere filiere) {
        return filieresPlafonnees.contains(filiere);
    }

    /** Annual ceiling for a household with {@code ayantsDroit} dependants (the last band applies "or more"). */
    public long plafondAnnuel(int ayantsDroit) {
        TranchePlafond retenue = plafonds.getFirst();
        for (TranchePlafond tranche : plafonds) {
            if (tranche.ayantsDroit() <= ayantsDroit) {
                retenue = tranche;
            }
        }
        return retenue.plafond();
    }

    public int delaiDepot(ModePaiement modePaiement) {
        return switch (modePaiement) {
            case REMBOURSEMENT -> delaiDepotRemboursement;
            case TIERS_PAYANT -> delaiTiersPayant;
        };
    }

    public Optional<Long> valeurLettre(LettreCle lettre) {
        return Optional.ofNullable(valeursLettres.get(lettre));
    }

    public Optional<ActeNomenclature> acte(String code) {
        return Optional.ofNullable(actes.get(code));
    }

    public Optional<Medicament> medicament(String codePct) {
        return Optional.ofNullable(medicaments.get(codePct));
    }

    public Optional<Prestataire> prestataire(String codeConventionnel) {
        return Optional.ofNullable(prestataires.get(codeConventionnel));
    }

    public String libelleApci(int codeApci) {
        return Objects.requireNonNullElse(libellesApci.get(codeApci), "APCI n° " + codeApci);
    }

    /** One row of the annual ceiling scale. */
    public record TranchePlafond(int ayantsDroit, long plafond) {
    }

    /** KE flat fee for coefficients in [de, a]. */
    public record TrancheKe(int de, int a, long forfait) {
    }
}
