package tn.nabd.cnam.domain.liquidation;

import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import tn.nabd.cnam.domain.CodeErreur;
import tn.nabd.cnam.domain.liquidation.FeuilleDeSoins.LigneActe;
import tn.nabd.cnam.domain.liquidation.FeuilleDeSoins.LigneMedicament;
import tn.nabd.cnam.domain.liquidation.Liquidation.Rejet;
import tn.nabd.cnam.domain.model.Assure;
import tn.nabd.cnam.domain.model.DecisionApci;
import tn.nabd.cnam.domain.model.EtatPlafond;
import tn.nabd.cnam.domain.model.Filiere;
import tn.nabd.cnam.domain.model.Medicament;
import tn.nabd.cnam.domain.model.Montants;
import tn.nabd.cnam.domain.model.Prestataire;
import tn.nabd.cnam.domain.model.SecteurPrestataire;
import tn.nabd.cnam.domain.model.StatutFeuille;
import tn.nabd.cnam.domain.model.TypeLigne;
import tn.nabd.cnam.domain.model.TypePrestataire;
import tn.nabd.cnam.domain.model.TypePrestation;
import tn.nabd.cnam.domain.referentiel.Referentiel;

/**
 * Liquidation of a care sheet under the CNAM rules (Décret 2007-1367, conventions 2020, research 03 §D.2).
 *
 * <ol>
 *   <li>admissibility, first failing rule wins: provider contracted; public filière only in a public structure
 *       (except emergencies); card valid and rights open (an emergency is never refused: the sheet becomes
 *       {@code A_REGULARISER}); deposit deadline; medicines in the V/E/I list and prior approval; family-doctor
 *       pathway of the private filière;</li>
 *   <li>pricing of each line: base = min(billed, conventional tariff) for an act, reference tariff × quantity for a
 *       medicine; rate of the prestation type, or 100 % for a line covered by an active APCI;</li>
 *   <li>annual ceiling (filières PRIVEE and REMBOURSEMENT): the CNAM share of the lines subject to it is imputed line by
 *       line, in sheet order, until the remaining amount is exhausted; the excess goes to the insured.</li>
 * </ol>
 * Pure function of its inputs: no clock, no I/O.
 */
public final class Liquidateur {

    /**
     * Specialties the insured of the private filière may consult directly (decree art. 11–14: gynaecology-obstetrics,
     * ophthalmology, paediatrics, dentistry). Codes follow the seed vocabulary (hypothesis: no such provider in the
     * data set yet).
     */
    static final Set<String> SPECIALITES_ACCES_DIRECT =
            Set.of("GYNECOLOGY_OBSTETRICS", "OPHTHALMOLOGY", "PEDIATRICS", "DENTISTRY");

    private final Referentiel referentiel;
    private final TarifConventionnel tarifConventionnel;

    public Liquidateur(Referentiel referentiel) {
        this.referentiel = Objects.requireNonNull(referentiel, "referentiel");
        this.tarifConventionnel = new TarifConventionnel(referentiel);
    }

    /**
     * @param plafond ceiling state of the care exercise; required when the insured's filière is subject to the annual
     *                ceiling, ignored otherwise
     */
    public Liquidation liquider(FeuilleDeSoins feuille, Assure assure, EtatPlafond plafond) {
        Objects.requireNonNull(feuille, "feuille");
        Objects.requireNonNull(assure, "assure");
        boolean plafonnee = referentiel.soumisAuPlafond(assure.filiere());
        if (plafonnee && plafond == null) {
            throw new IllegalArgumentException("ceiling state required for filière " + assure.filiere());
        }
        long montantFacture = montantFacture(feuille);

        Optional<Prestataire> prestataire = referentiel.prestataire(feuille.codeConventionnelPrestataire())
                .filter(Prestataire::conventionne);
        if (prestataire.isEmpty()) {
            return Liquidation.rejetee(new Rejet(CodeErreur.PRESTATAIRE_NON_CONVENTIONNE,
                    "Le prestataire " + feuille.codeConventionnelPrestataire()
                            + " n'est pas conventionné par la CNAM."), montantFacture);
        }
        if (assure.filiere() == Filiere.PUBLIQUE && prestataire.get().secteur() != SecteurPrestataire.PUBLIC
                && !feuille.urgence()) {
            return Liquidation.rejetee(new Rejet(CodeErreur.PRESTATAIRE_NON_CONVENTIONNE,
                    "Le prestataire " + feuille.codeConventionnelPrestataire() + " n'est pas une structure publique :"
                            + " il n'est pas accessible en filière publique."), montantFacture);
        }

        if (!assure.beneficiaireConnu(feuille.beneficiaire())) {
            return Liquidation.rejetee(new Rejet(CodeErreur.ASSURE_INCONNU,
                    "Aucun bénéficiaire de qualité " + feuille.beneficiaire().qualite() + " et de rang "
                            + feuille.beneficiaire().rang() + " n'est rattaché à l'assuré " + assure.identifiantUnique()
                            + "."), montantFacture);
        }

        boolean aRegulariser = false;
        if (!assure.carteSoins().valideLe(feuille.dateSoins())) {
            if (!feuille.urgence()) {
                return Liquidation.rejetee(new Rejet(CodeErreur.CARTE_EXPIREE,
                        "La carte de soins " + assure.carteSoins().numero() + " de l'assuré " + assure.identifiantUnique()
                                + " a expiré le " + assure.carteSoins().dateValidite() + "."), montantFacture);
            }
            aRegulariser = true;
        }
        if (!assure.droitsOuverts()) {
            if (!feuille.urgence()) {
                return Liquidation.rejetee(new Rejet(CodeErreur.DROITS_FERMES,
                        "Les droits de l'assuré " + assure.identifiantUnique() + " sont fermés au " + feuille.dateSoins()
                                + " (motif : " + assure.motifFermeture() + ")."), montantFacture);
            }
            aRegulariser = true;
        }

        Optional<Rejet> rejet = controlerDelaiDeDepot(feuille).or(() -> controlerMedicaments(feuille));
        if (rejet.isPresent()) {
            return Liquidation.rejetee(rejet.get(), montantFacture);
        }

        Optional<DecisionApci> apci = assure.apciCouvrant(feuille.numeroDecisionApci(), feuille.dateSoins());
        rejet = controlerParcoursMedecinFamille(feuille, assure, prestataire.get(), apci.isPresent());
        if (rejet.isPresent()) {
            return Liquidation.rejetee(rejet.get(), montantFacture);
        }

        List<LigneTarifee> lignes = tarifer(feuille, apci.isPresent(), plafonnee);
        if (aRegulariser) {
            return aRegulariser(lignes, plafonnee ? plafond.reliquat() : null);
        }
        if (plafonnee && plafond.reliquat() == 0 && lignes.stream().noneMatch(LigneTarifee::horsPlafond)) {
            return Liquidation.rejetee(new Rejet(CodeErreur.PLAFOND_ATTEINT,
                    "Le plafond annuel " + plafond.exercice() + " de l'assuré " + assure.identifiantUnique() + " ("
                            + Montants.enDinars(plafond.plafondAnnuel()) + ") est entièrement consommé."),
                    montantFacture);
        }
        return imputer(lignes, plafonnee ? plafond.reliquat() : null);
    }

    // ---------------------------------------------------------------------------------------------- admissibility

    private Optional<Rejet> controlerDelaiDeDepot(FeuilleDeSoins feuille) {
        long jours = ChronoUnit.DAYS.between(feuille.dateSoins(), feuille.dateDepot());
        int delai = referentiel.delaiDepot(feuille.modePaiement());
        if (jours <= delai) {
            return Optional.empty();
        }
        String nature = switch (feuille.modePaiement()) {
            case REMBOURSEMENT -> "dépôt du bulletin de soins en remboursement";
            case TIERS_PAYANT -> "note d'honoraires en tiers payant";
        };
        return Optional.of(new Rejet(CodeErreur.DELAI_DEPOT_DEPASSE,
                "Dépôt le " + feuille.dateDepot() + ", " + jours + " jours après les soins du " + feuille.dateSoins()
                        + " : délai de " + delai + " jours dépassé (" + nature + ")."));
    }

    private Optional<Rejet> controlerMedicaments(FeuilleDeSoins feuille) {
        for (LigneMedicament ligne : feuille.medicaments()) {
            Optional<Medicament> medicament = referentiel.medicament(ligne.codePct());
            if (medicament.isEmpty() || medicament.get().categorie().typePrestation().isEmpty()) {
                return Optional.of(new Rejet(CodeErreur.MEDICAMENT_NON_REMBOURSABLE,
                        "Le médicament " + ligne.codePct() + " n'est pas remboursable par le régime de base"
                                + " (absent de la liste V/E/I ou hors régime)."));
            }
            if (medicament.get().accordPrealableRequis() && !ligne.accordPrealableFourni()) {
                return Optional.of(new Rejet(CodeErreur.ACCORD_PREALABLE_REQUIS,
                        "Le médicament " + ligne.codePct() + " (" + medicament.get().nomCommercial()
                                + ") est soumis à accord préalable : référence d'accord manquante."));
            }
        }
        return Optional.empty();
    }

    /**
     * Private filière: outside an emergency, a doctor other than the insured's family doctor may only be consulted
     * on referral, unless the specialty is directly accessible or every line is APCI or dental care.
     */
    private Optional<Rejet> controlerParcoursMedecinFamille(
            FeuilleDeSoins feuille, Assure assure, Prestataire prestataire, boolean apciActive) {
        if (assure.filiere() != Filiere.PRIVEE || feuille.urgence() || feuille.orienteParMedecinFamille()
                || prestataire.type() != TypePrestataire.MEDECIN
                || prestataire.codeConventionnel().equals(assure.codeMedecinFamille())
                || (prestataire.specialite() != null && SPECIALITES_ACCES_DIRECT.contains(prestataire.specialite()))) {
            return Optional.empty();
        }
        boolean ligneHorsParcours = feuille.actes().stream()
                .anyMatch(acte -> !(acte.lieApci() && apciActive) && acte.typePrestation() != TypePrestation.DENTAIRE)
                || feuille.medicaments().stream().anyMatch(medicament -> !(medicament.lieApci() && apciActive));
        if (!ligneHorsParcours) {
            return Optional.empty();
        }
        return Optional.of(new Rejet(CodeErreur.MEDECIN_FAMILLE_REQUIS,
                "Filière privée : consultation de " + prestataire.nom() + " (" + prestataire.codeConventionnel()
                        + ") sans orientation par le médecin de famille " + assure.codeMedecinFamille() + "."));
    }

    // ---------------------------------------------------------------------------------------------------- pricing

    private long montantFacture(FeuilleDeSoins feuille) {
        long total = feuille.actes().stream().mapToLong(LigneActe::montantHonoraires).sum();
        for (LigneMedicament ligne : feuille.medicaments()) {
            total += referentiel.medicament(ligne.codePct())
                    .map(medicament -> Math.multiplyExact(medicament.prixPublic(), (long) ligne.quantite()))
                    .orElse(0L);
        }
        return total;
    }

    private List<LigneTarifee> tarifer(FeuilleDeSoins feuille, boolean apciActive, boolean filierePlafonnee) {
        List<LigneTarifee> lignes = new ArrayList<>();
        for (LigneActe acte : feuille.actes()) {
            long tarif = tarifConventionnel.tarif(acte.lettreCle(), acte.coefficient(), acte.codeActe());
            boolean couvertApci = acte.lieApci() && apciActive;
            lignes.add(ligne(TypeLigne.ACTE, acte.codeActe(), acte.typePrestation(), acte.montantHonoraires(),
                    Math.min(acte.montantHonoraires(), tarif), couvertApci, filierePlafonnee));
        }
        for (LigneMedicament ligne : feuille.medicaments()) {
            Medicament medicament = referentiel.medicament(ligne.codePct()).orElseThrow();
            TypePrestation type = medicament.categorie().typePrestation().orElseThrow();
            long facture = Math.multiplyExact(medicament.prixPublic(), (long) ligne.quantite());
            long base = Math.multiplyExact(medicament.tarifReference(), (long) ligne.quantite());
            lignes.add(ligne(TypeLigne.MEDICAMENT, ligne.codePct(), type, facture, Math.min(base, facture),
                    ligne.lieApci() && apciActive, filierePlafonnee));
        }
        return lignes;
    }

    private LigneTarifee ligne(TypeLigne typeLigne, String code, TypePrestation type, long facture, long base,
                               boolean couvertApci, boolean filierePlafonnee) {
        int taux = couvertApci ? referentiel.tauxApci() : referentiel.taux(type);
        boolean horsPlafond = !filierePlafonnee || couvertApci || referentiel.horsPlafondParNature(type);
        return new LigneTarifee(typeLigne, code, type, facture, base, taux, Montants.pourcentage(base, taux), horsPlafond);
    }

    // ------------------------------------------------------------------------------------------------- imputation

    private static Liquidation imputer(List<LigneTarifee> lignes, Long reliquatInitial) {
        long reliquat = reliquatInitial == null ? 0 : reliquatInitial;
        long imputation = 0;
        List<Decompte> decomptes = new ArrayList<>();
        for (LigneTarifee ligne : lignes) {
            long part = ligne.partTheorique();
            if (!ligne.horsPlafond()) {
                part = Math.min(part, reliquat);
                reliquat -= part;
                imputation += part;
            }
            decomptes.add(ligne.decompte(part));
        }
        return totaliser(StatutFeuille.ACCEPTEE, decomptes, reliquatInitial == null ? null : reliquat, imputation);
    }

    /** Emergency without valid rights: the sheet is issued, the CNAM share is suspended until regularisation. */
    private static Liquidation aRegulariser(List<LigneTarifee> lignes, Long reliquat) {
        List<Decompte> decomptes = lignes.stream().map(ligne -> ligne.decompte(0)).toList();
        return totaliser(StatutFeuille.A_REGULARISER, decomptes, reliquat, 0);
    }

    private static Liquidation totaliser(StatutFeuille statut, List<Decompte> decomptes, Long reliquatApres,
                                         long imputation) {
        long total = decomptes.stream().mapToLong(Decompte::montantFacture).sum();
        long part = decomptes.stream().mapToLong(Decompte::partCnam).sum();
        boolean horsPlafond = decomptes.stream().allMatch(Decompte::horsPlafond);
        return new Liquidation(statut, null, decomptes, total, part, total - part, reliquatApres, horsPlafond, imputation);
    }

    /** A priced line before ceiling imputation. */
    private record LigneTarifee(
            TypeLigne typeLigne,
            String code,
            TypePrestation typePrestation,
            long montantFacture,
            long baseRemboursement,
            int taux,
            long partTheorique,
            boolean horsPlafond) {

        Decompte decompte(long partCnam) {
            return new Decompte(typeLigne, code, typePrestation, montantFacture, baseRemboursement, taux, partCnam,
                    montantFacture - partCnam, horsPlafond);
        }
    }
}
