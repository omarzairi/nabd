package tn.nabd.cnam.adapter.persistence.seed;

import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import tn.nabd.cnam.domain.CodeErreur;
import tn.nabd.cnam.domain.model.ActeNomenclature;
import tn.nabd.cnam.domain.model.Assure;
import tn.nabd.cnam.domain.model.CaisseAffiliation;
import tn.nabd.cnam.domain.model.CarteSoins;
import tn.nabd.cnam.domain.model.CategorieMedicament;
import tn.nabd.cnam.domain.model.CouleurCarte;
import tn.nabd.cnam.domain.model.DecisionApci;
import tn.nabd.cnam.domain.model.Filiere;
import tn.nabd.cnam.domain.model.LettreCle;
import tn.nabd.cnam.domain.model.Medicament;
import tn.nabd.cnam.domain.model.ModePaiement;
import tn.nabd.cnam.domain.model.MotifFermeture;
import tn.nabd.cnam.domain.model.Prestataire;
import tn.nabd.cnam.domain.model.SecteurPrestataire;
import tn.nabd.cnam.domain.model.SeveriteAllergie;
import tn.nabd.cnam.domain.model.Sexe;
import tn.nabd.cnam.domain.model.StatutDecisionApci;
import tn.nabd.cnam.domain.model.StatutFeuille;
import tn.nabd.cnam.domain.model.TypePrestataire;
import tn.nabd.cnam.domain.model.TypePrestation;
import tn.nabd.cnam.domain.model.dossier.DossierClinique;
import tn.nabd.cnam.domain.model.dossier.DossierClinique.Allergie;
import tn.nabd.cnam.domain.model.dossier.DossierClinique.Antecedent;
import tn.nabd.cnam.domain.model.dossier.DossierClinique.Identite;
import tn.nabd.cnam.domain.model.dossier.DossierClinique.LignePrescription;
import tn.nabd.cnam.domain.model.historique.BulletinArchive;
import tn.nabd.cnam.domain.model.historique.BulletinArchive.ActeHistorique;
import tn.nabd.cnam.domain.model.historique.BulletinArchive.BulletinResume;
import tn.nabd.cnam.domain.referentiel.Referentiel;
import tn.nabd.cnam.domain.referentiel.Referentiel.TrancheKe;
import tn.nabd.cnam.domain.referentiel.Referentiel.TranchePlafond;

/**
 * Anti-corruption mapping of the shared seed (English platform vocabulary, YAML) into the CNAM domain model.
 * Fails fast on any inconsistency instead of loading a half-valid data set.
 */
public final class SeedMapper {

    private final SeedData seed;
    private final Referentiel referentiel;

    public SeedMapper(SeedData seed) {
        this.seed = Objects.requireNonNull(seed, "seed");
        this.referentiel = mapReferentiel(seed.cnam());
    }

    public Referentiel referentiel() {
        return referentiel;
    }

    /** Exercise of the opening ceiling balances ({@code meta.fiscalYear}). */
    public int exerciceOuverture() {
        return seed.meta().fiscalYear();
    }

    /** First sheet sequence number for sheets issued by the service ({@code cnam.nextCareSheetSequence}). */
    public int prochainNumeroBulletin() {
        return seed.cnam().nextCareSheetSequence();
    }

    /** Opening consumed amount of the fiscal year, by identifiant unique (insured subject to a ceiling only). */
    public Map<String, Long> soldesOuverture() {
        Map<String, Long> soldes = new LinkedHashMap<>();
        seed.cnam().insured().stream()
                .filter(insured -> insured.plafond() != null)
                .forEach(insured -> soldes.put(insured.identifiantUnique(), insured.plafond().consumedMillimes()));
        safe(seed.cnam().testInsured()).stream()
                .filter(insured -> insured.plafond() != null)
                .forEach(insured -> soldes.put(insured.identifiantUnique(), insured.plafond().consumedMillimes()));
        return soldes;
    }

    public List<Assure> assures() {
        List<Assure> assures = new ArrayList<>();
        for (SeedData.Insured insured : seed.cnam().insured()) {
            assures.add(new Assure(
                    insured.identifiantUnique(),
                    CaisseAffiliation.valueOf(insured.caisseAffiliation()),
                    Filiere.valueOf(insured.filiere()),
                    insured.codeMedecinFamille(),
                    insured.droitsOuverts(),
                    motif(insured.motifFermeture()),
                    insured.dependants(),
                    carte(insured.carteSoins()),
                    safe(insured.apciDecisions()).stream().map(this::decision).toList()));
        }
        for (SeedData.TestInsured insured : safe(seed.cnam().testInsured())) {
            assures.add(new Assure(
                    insured.identifiantUnique(),
                    CaisseAffiliation.valueOf(insured.caisseAffiliation()),
                    Filiere.valueOf(insured.filiere()),
                    insured.codeMedecinFamille(),
                    insured.droitsOuverts(),
                    motif(insured.motifFermeture()),
                    insured.dependants(),
                    carte(insured.carteSoins()),
                    List.of()));
        }
        return assures;
    }

    public List<DossierClinique> dossiers() {
        OffsetDateTime miseAJour = seed.meta().referenceDate().atTime(LocalTime.MIDNIGHT).atOffset(ZoneOffset.UTC);
        Map<java.util.UUID, String> identifiantParPatient = seed.cnam().insured().stream()
                .filter(insured -> insured.patientId() != null)
                .collect(Collectors.toMap(SeedData.Insured::patientId, SeedData.Insured::identifiantUnique));
        List<DossierClinique> dossiers = new ArrayList<>();
        for (SeedData.Patient patient : safe(seed.patients())) {
            String identifiant = Objects.requireNonNull(identifiantParPatient.get(patient.id()),
                    () -> "patient " + patient.id() + " has no CNAM insured record");
            if (!identifiant.equals(patient.cnamIdentifier())) {
                throw new IllegalStateException("patient " + patient.id() + ": cnamIdentifier " + patient.cnamIdentifier()
                        + " != insured " + identifiant);
            }
            List<LignePrescription> lignes = safe(seed.prescriptions()).stream()
                    .filter(prescription -> prescription.patientId().equals(patient.id()))
                    .flatMap(prescription -> prescription.lines().stream().map(line -> new LignePrescription(
                            prescription.id(),
                            line.lineNumber(),
                            line.codePct(),
                            line.dosage(),
                            prescription.issuedAt().withOffsetSameInstant(ZoneOffset.UTC).toLocalDate(),
                            prescription.validUntil(),
                            "ACTIVE".equals(prescription.status()))))
                    .toList();
            dossiers.add(new DossierClinique(
                    identifiant,
                    new Identite(patient.familyName(), patient.givenName(), patient.birthDate(), sexe(patient.sex())),
                    patient.bloodGroup(),
                    safe(patient.conditions()).stream()
                            .map(c -> new Antecedent(c.icd10Code(), c.label(), c.since(), c.active(), c.apci()))
                            .toList(),
                    safe(patient.allergies()).stream()
                            .map(a -> new Allergie(a.substance(), a.reaction(), severite(a.severity())))
                            .toList(),
                    lignes,
                    miseAJour));
        }
        for (SeedData.TestInsured insured : safe(seed.cnam().testInsured())) {
            dossiers.add(new DossierClinique(
                    insured.identifiantUnique(),
                    new Identite(insured.nom(), insured.prenom(), insured.dateNaissance(), Sexe.valueOf(insured.sexe())),
                    null,
                    List.of(),
                    List.of(),
                    List.of(),
                    miseAJour));
        }
        return dossiers;
    }

    /** Historical care sheets of the data set, with their acts resolved from the act catalogue. */
    public List<BulletinArchive> bulletins() {
        List<BulletinArchive> bulletins = new ArrayList<>();
        for (SeedData.CareSheet sheet : safe(seed.cnam().careSheets())) {
            List<ActeHistorique> actes = safe(sheet.actes()).stream().map(acte -> {
                ActeNomenclature nomenclature = referentiel.acte(acte.codeActe()).orElseThrow(() ->
                        new IllegalStateException(sheet.numeroBS() + ": unknown act " + acte.codeActe()));
                return new ActeHistorique(
                        sheet.dateSoins(),
                        nomenclature.code(),
                        nomenclature.libelle(),
                        nomenclature.typePrestation(),
                        nomenclature.lettreCle(),
                        nomenclature.coefficient(),
                        sheet.codeConventionnelPrestataire(),
                        acte.diagnosticCIM10(),
                        sheet.numeroBS());
            }).toList();
            bulletins.add(new BulletinArchive(
                    sheet.identifiantUnique(),
                    ModePaiement.valueOf(sheet.modePaiement()),
                    new BulletinResume(
                            sheet.numeroBS(),
                            sheet.dateSoins(),
                            sheet.dateDepot(),
                            sheet.codeConventionnelPrestataire(),
                            sheet.montantTotal(),
                            sheet.partCNAM(),
                            sheet.ticketModerateur(),
                            sheet.horsPlafond(),
                            StatutFeuille.valueOf(sheet.statut()),
                            sheet.motifRejet() == null ? null : CodeErreur.valueOf(sheet.motifRejet())),
                    actes));
        }
        return bulletins;
    }

    // ------------------------------------------------------------------------------------------------------------

    private static Referentiel mapReferentiel(SeedData.Cnam cnam) {
        SeedData.ReferenceTables tables = cnam.referenceTables();
        Map<TypePrestation, Integer> taux = new EnumMap<>(TypePrestation.class);
        tables.rates().percentByPrestationType().forEach((type, percent) -> taux.put(TypePrestation.valueOf(type), percent));
        Set<TypePrestation> horsPlafond = EnumSet.noneOf(TypePrestation.class);
        safe(tables.rates().outsideCeilingPrestationTypes()).forEach(type -> horsPlafond.add(TypePrestation.valueOf(type)));
        Set<Filiere> filieresPlafonnees = EnumSet.noneOf(Filiere.class);
        tables.annualCeilings().appliesToFilieres().forEach(filiere -> filieresPlafonnees.add(Filiere.valueOf(filiere)));

        Map<LettreCle, Long> valeurs = new EnumMap<>(LettreCle.class);
        for (SeedData.Letter letter : tables.keyLetters().letters()) {
            LettreCle lettre = LettreCle.depuisCode(letter.code());
            if (letter.valueMillimes() != null) {
                valeurs.put(lettre, letter.valueMillimes());
            }
        }
        return new Referentiel(
                taux,
                tables.rates().apciPercent(),
                horsPlafond,
                filieresPlafonnees,
                tables.annualCeilings().byDependants().stream()
                        .map(band -> new TranchePlafond(band.dependants(), band.ceilingMillimes()))
                        .toList(),
                tables.deadlines().depotBulletinJours(),
                tables.deadlines().noteHonorairesTiersPayantJours(),
                valeurs,
                tables.keyLetters().keBands().stream()
                        .map(band -> new TrancheKe(band.from(), band.to(), band.flatFeeMillimes()))
                        .toList(),
                tables.keyLetters().keAbove90ValueMillimes(),
                index(tables.actCatalogue().stream().map(act -> new ActeNomenclature(
                        act.code(),
                        act.label(),
                        TypePrestation.valueOf(act.prestationType()),
                        LettreCle.depuisCode(act.keyLetter()),
                        act.coefficient(),
                        act.tariffMillimes())).toList(), ActeNomenclature::code),
                tables.apciList().stream().collect(Collectors.toMap(SeedData.ApciEntry::code, SeedData.ApciEntry::label)),
                index(tables.medicines().stream().map(medicine -> new Medicament(
                        medicine.codePct(),
                        medicine.brandName(),
                        medicine.dci(),
                        medicine.atcCode(),
                        CategorieMedicament.valueOf(medicine.category()),
                        medicine.publicPriceMillimes(),
                        medicine.referenceTariffMillimes(),
                        medicine.priorApprovalRequired())).toList(), Medicament::codePct),
                index(cnam.providers().stream().map(provider -> new Prestataire(
                        provider.codeConventionnel(),
                        TypePrestataire.valueOf(provider.type()),
                        provider.name(),
                        SecteurPrestataire.valueOf(provider.secteur()),
                        provider.specialty(),
                        provider.conventionne())).toList(), Prestataire::codeConventionnel));
    }

    private DecisionApci decision(SeedData.Apci apci) {
        return new DecisionApci(
                apci.numeroDecision(),
                apci.codeAPCI(),
                referentiel.libelleApci(apci.codeAPCI()),
                apci.diagnosticCIM10(),
                apci.dateDebut(),
                apci.dureeMois(),
                StatutDecisionApci.valueOf(apci.statut()),
                apci.codeMedecinTraitant());
    }

    private static CarteSoins carte(SeedData.Card card) {
        return new CarteSoins(card.numero(), CouleurCarte.valueOf(card.couleur()), card.dateValidite());
    }

    private static MotifFermeture motif(String motif) {
        return motif == null ? null : MotifFermeture.valueOf(motif);
    }

    private static Sexe sexe(String sex) {
        return switch (sex) {
            case "MALE", "M" -> Sexe.M;
            case "FEMALE", "F" -> Sexe.F;
            default -> throw new IllegalStateException("unknown sex " + sex);
        };
    }

    private static SeveriteAllergie severite(String severity) {
        return switch (severity) {
            case "MILD" -> SeveriteAllergie.LEGERE;
            case "MODERATE" -> SeveriteAllergie.MODEREE;
            case "SEVERE" -> SeveriteAllergie.SEVERE;
            default -> throw new IllegalStateException("unknown allergy severity " + severity);
        };
    }

    private static <T> Map<String, T> index(Collection<T> values, Function<T, String> key) {
        Map<String, T> map = new LinkedHashMap<>();
        for (T value : values) {
            if (map.put(key.apply(value), value) != null) {
                throw new IllegalStateException("duplicate reference code " + key.apply(value));
            }
        }
        return map;
    }

    private static <T> List<T> safe(List<T> list) {
        return list == null ? List.of() : list;
    }
}
