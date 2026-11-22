package tn.nabd.cnam.adapter.persistence.seed;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import tn.nabd.cnam.adapter.persistence.JdbcReferentielRepository;
import tn.nabd.cnam.domain.model.ActeNomenclature;
import tn.nabd.cnam.domain.model.Assure;
import tn.nabd.cnam.domain.model.DecisionApci;
import tn.nabd.cnam.domain.model.Medicament;
import tn.nabd.cnam.domain.model.Prestataire;
import tn.nabd.cnam.domain.model.TypePrestation;
import tn.nabd.cnam.domain.model.dossier.DossierClinique;
import tn.nabd.cnam.domain.model.historique.BulletinArchive;
import tn.nabd.cnam.domain.model.historique.BulletinArchive.ActeHistorique;
import tn.nabd.cnam.domain.referentiel.Referentiel;

/**
 * Writes the shared seed into the CNAM schema. Idempotent: rows are upserted by primary key (update, then insert when
 * absent) and child collections of seed-owned rows are replaced, so loading the same seed twice leaves the database
 * unchanged. Sheets issued by the service (origin ISSUED) are never touched.
 */
@Component
public class JdbcSeedStore {


    private final JdbcClient jdbc;

    public JdbcSeedStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Counts of the rows written, for the start-up log. */
    public record Bilan(int prestataires, int medicaments, int assures, int dossiers, int bulletins) {
    }

    public Bilan enregistrer(SeedData seed, SeedMapper mapper) {
        Referentiel referentiel = mapper.referentiel();
        enregistrerReferentiel(seed, mapper, referentiel);
        List<Assure> assures = mapper.assures();
        assures.forEach(this::enregistrerAssure);
        mapper.soldesOuverture().forEach((identifiant, consomme) ->
                upsert("ceiling_opening_balance", keys("identifiant", "fiscal_year"), columns("consumed_millimes"),
                        consomme, identifiant, mapper.exerciceOuverture()));
        List<DossierClinique> dossiers = mapper.dossiers();
        dossiers.forEach(this::enregistrerDossier);
        List<BulletinArchive> bulletins = mapper.bulletins();
        bulletins.forEach(this::enregistrerBulletin);
        return new Bilan(referentiel.prestataires().size(), referentiel.medicaments().size(), assures.size(),
                dossiers.size(), bulletins.size());
    }

    // ------------------------------------------------------------------------------------------------- referential

    private void enregistrerReferentiel(SeedData seed, SeedMapper mapper, Referentiel referentiel) {
        Map<String, Long> parametres = Map.of(
                JdbcReferentielRepository.APCI_PERCENT, (long) referentiel.tauxApci(),
                JdbcReferentielRepository.DEPOSIT_DEADLINE_REIMBURSEMENT_DAYS, (long) referentiel.delaiDepotRemboursement(),
                JdbcReferentielRepository.DEPOSIT_DEADLINE_THIRD_PARTY_DAYS, (long) referentiel.delaiTiersPayant(),
                JdbcReferentielRepository.KE_ABOVE_90_VALUE_MILLIMES, referentiel.valeurKeAuDela90(),
                JdbcReferentielRepository.NEXT_CARE_SHEET_SEQUENCE, (long) mapper.prochainNumeroBulletin(),
                JdbcReferentielRepository.OPENING_FISCAL_YEAR, (long) mapper.exerciceOuverture());
        parametres.forEach((name, value) -> upsert("ref_parameter", keys("name"), columns("param_value"), value, name));

        for (TypePrestation type : TypePrestation.values()) {
            upsert("ref_rate", keys("prestation_type"), columns("rate_percent", "outside_ceiling"),
                    referentiel.taux(type), referentiel.horsPlafondParNature(type), type.name());
        }
        jdbc.sql("DELETE FROM ref_ceiling_filiere").update();
        referentiel.filieresPlafonnees().stream().sorted().forEach(filiere ->
                jdbc.sql("INSERT INTO ref_ceiling_filiere (filiere) VALUES (?)").param(filiere.name()).update());
        referentiel.plafonds().forEach(tranche -> upsert("ref_annual_ceiling", keys("dependants"),
                columns("ceiling_millimes"), tranche.plafond(), tranche.ayantsDroit()));
        // Labels are not part of the pricing model: they are written from the raw seed.
        seed.cnam().referenceTables().keyLetters().letters().forEach(letter -> upsert("ref_key_letter", keys("code"),
                columns("label", "value_millimes"), letter.label(), letter.valueMillimes(), letter.code()));
        referentiel.tranchesKe().forEach(tranche -> upsert("ref_ke_band", keys("coefficient_from"),
                columns("coefficient_to", "flat_fee_millimes"), tranche.a(), tranche.forfait(), tranche.de()));
        for (ActeNomenclature acte : referentiel.actes().values()) {
            upsert("ref_act", keys("code"),
                    columns("label", "prestation_type", "key_letter", "coefficient", "tariff_millimes"),
                    acte.libelle(), acte.typePrestation().name(), acte.lettreCle().code(), acte.coefficient(),
                    acte.tarif(), acte.code());
        }
        referentiel.libellesApci().forEach((code, libelle) ->
                upsert("ref_apci", keys("code"), columns("label"), libelle, code));
        for (Medicament medicament : referentiel.medicaments().values()) {
            upsert("ref_medicine", keys("code_pct"),
                    columns("brand_name", "dci", "atc_code", "category", "public_price_millimes",
                            "reference_tariff_millimes", "prior_approval_required"),
                    medicament.nomCommercial(), medicament.dci(), medicament.codeAtc(), medicament.categorie().name(),
                    medicament.prixPublic(), medicament.tarifReference(), medicament.accordPrealableRequis(),
                    medicament.codePct());
        }
        for (Prestataire prestataire : referentiel.prestataires().values()) {
            upsert("provider", keys("code"), columns("kind", "name", "sector", "specialty", "contracted"),
                    prestataire.type().name(), prestataire.nom(), prestataire.secteur().name(),
                    prestataire.specialite(), prestataire.conventionne(), prestataire.codeConventionnel());
        }
    }

    // ------------------------------------------------------------------------------------------- insured and DPI

    private void enregistrerAssure(Assure assure) {
        upsert("insured", keys("identifiant"),
                columns("affiliation_fund", "filiere", "family_doctor_code", "rights_open", "closure_reason",
                        "dependants", "card_number", "card_colour", "card_valid_until"),
                assure.caisseAffiliation().name(), assure.filiere().name(), assure.codeMedecinFamille(),
                assure.droitsOuverts(), assure.motifFermeture() == null ? null : assure.motifFermeture().name(),
                assure.ayantsDroit(), assure.carteSoins().numero(), assure.carteSoins().couleur().name(),
                assure.carteSoins().dateValidite(), assure.identifiantUnique());
        jdbc.sql("DELETE FROM apci_decision WHERE identifiant = ?").param(assure.identifiantUnique()).update();
        for (DecisionApci decision : assure.decisionsApci()) {
            jdbc.sql("""
                            INSERT INTO apci_decision (decision_number, identifiant, apci_code, icd10_code, start_date,
                                duration_months, status, treating_doctor_code)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?)""")
                    .params(decision.numeroDecision(), assure.identifiantUnique(), decision.codeApci(),
                            decision.diagnosticCim10(), decision.dateDebut(), decision.dureeMois(),
                            decision.statut().name(), decision.codeMedecinTraitant())
                    .update();
        }
    }

    private void enregistrerDossier(DossierClinique dossier) {
        String identifiant = dossier.identifiantUnique();
        upsert("patient_record", keys("identifiant"),
                columns("family_name", "given_name", "birth_date", "sex", "blood_group", "updated_at"),
                dossier.identite().nom(), dossier.identite().prenom(), dossier.identite().dateNaissance(),
                dossier.identite().sexe().name(), dossier.groupeSanguin(), dossier.dateMiseAJour(), identifiant);
        jdbc.sql("DELETE FROM medical_condition WHERE identifiant = ?").param(identifiant).update();
        jdbc.sql("DELETE FROM allergy WHERE identifiant = ?").param(identifiant).update();
        jdbc.sql("DELETE FROM prescription_line WHERE identifiant = ?").param(identifiant).update();
        int ordinal = 0;
        for (DossierClinique.Antecedent antecedent : dossier.antecedents()) {
            jdbc.sql("""
                            INSERT INTO medical_condition (identifiant, ordinal, icd10_code, label, since, active, apci)
                            VALUES (?, ?, ?, ?, ?, ?, ?)""")
                    .params(identifiant, ++ordinal, antecedent.codeCim10(), antecedent.libelle(),
                            antecedent.dateDebut(), antecedent.actif(), antecedent.apci())
                    .update();
        }
        ordinal = 0;
        for (DossierClinique.Allergie allergie : dossier.allergies()) {
            jdbc.sql("INSERT INTO allergy (identifiant, ordinal, substance, reaction, severity) VALUES (?, ?, ?, ?, ?)")
                    .params(identifiant, ++ordinal, allergie.substance(), allergie.reaction(), allergie.severite().name())
                    .update();
        }
        for (DossierClinique.LignePrescription ligne : dossier.prescriptions()) {
            jdbc.sql("""
                            INSERT INTO prescription_line (prescription_id, line_number, identifiant, code_pct, posology,
                                start_date, valid_until, active)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?)""")
                    .params(ligne.prescriptionId(), ligne.numeroLigne(), identifiant, ligne.codePct(), ligne.posologie(),
                            ligne.dateDebut(), ligne.validiteFin(), ligne.active())
                    .update();
        }
    }

    // -------------------------------------------------------------------------------------- historical care sheets

    private void enregistrerBulletin(BulletinArchive bulletin) {
        BulletinArchive.BulletinResume resume = bulletin.resume();
        // Historical extract: already included in the opening ceiling balance, so nothing is imputed again.
        upsert("care_sheet", keys("care_sheet_number"),
                columns("issuer_reference", "identifiant", "origin", "care_date", "deposit_date", "provider_code",
                        "payment_mode", "emergency", "fiscal_year", "total_millimes", "cnam_share_millimes",
                        "copayment_millimes", "remaining_after_millimes", "outside_ceiling",
                        "ceiling_imputed_millimes", "status", "rejection_reason", "issued_at"),
                null, bulletin.identifiantUnique(), "SEED", resume.dateSoins(), resume.dateDepot(),
                resume.codeConventionnelPrestataire(), bulletin.modePaiement().name(), false,
                resume.dateSoins().getYear(), resume.montantTotal(), resume.partCnam(), resume.ticketModerateur(),
                null, resume.horsPlafond(), 0L, resume.statut().name(),
                resume.motifRejet() == null ? null : resume.motifRejet().name(), null, resume.numeroBs());
        jdbc.sql("DELETE FROM care_sheet_line WHERE care_sheet_number = ?").param(resume.numeroBs()).update();
        int numero = 0;
        for (ActeHistorique acte : bulletin.actes()) {
            jdbc.sql("""
                            INSERT INTO care_sheet_line (care_sheet_number, line_number, line_type, code, label,
                                prestation_type, key_letter, coefficient, icd10_code)
                            VALUES (?, ?, 'ACTE', ?, ?, ?, ?, ?, ?)""")
                    .params(resume.numeroBs(), ++numero, acte.codeActe(), acte.libelle(), acte.typePrestation().name(),
                            acte.lettreCle().code(), acte.coefficient(), acte.diagnosticCim10())
                    .update();
        }
    }

    // ------------------------------------------------------------------------------------------------------ upsert

    /** UPDATE by key, then INSERT when no row matched. {@code values} = value columns then key columns, in order. */
    private void upsert(String table, List<String> keys, List<String> columns, Object... values) {
        List<Object> parameters = new ArrayList<>(Arrays.asList(values));
        String update = "UPDATE " + table + " SET "
                + columns.stream().map(column -> column + " = ?").collect(Collectors.joining(", "))
                + " WHERE " + keys.stream().map(key -> key + " = ?").collect(Collectors.joining(" AND "));
        if (jdbc.sql(update).params(parameters).update() == 0) {
            List<String> all = Stream.concat(columns.stream(), keys.stream()).toList();
            String insert = "INSERT INTO " + table + " (" + String.join(", ", all) + ") VALUES ("
                    + all.stream().map(column -> "?").collect(Collectors.joining(", ")) + ")";
            jdbc.sql(insert).params(parameters).update();
        }
    }

    private static List<String> keys(String... keys) {
        return List.of(keys);
    }

    private static List<String> columns(String... columns) {
        return List.of(columns);
    }
}
