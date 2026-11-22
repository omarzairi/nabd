package tn.nabd.cnam.adapter.persistence.seed;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Typed view of the parts of {@code contracts/seed/seed-data.yaml} used by cnam-soap (unknown keys are ignored).
 * Component names follow the YAML keys exactly.
 */
public record SeedData(Meta meta, List<Patient> patients, List<Prescription> prescriptions, Cnam cnam) {

    public record Meta(LocalDate referenceDate, int fiscalYear) {
    }

    public record Patient(
            UUID id,
            int number,
            String cnamIdentifier,
            String givenName,
            String familyName,
            LocalDate birthDate,
            String sex,
            String bloodGroup,
            List<Condition> conditions,
            List<Allergy> allergies) {
    }

    public record Condition(String icd10Code, String label, LocalDate since, boolean active, boolean apci, Integer apciCode) {
    }

    public record Allergy(String substance, String reaction, String severity) {
    }

    public record Prescription(
            UUID id,
            UUID patientId,
            OffsetDateTime issuedAt,
            LocalDate validUntil,
            String status,
            boolean apciRelated,
            List<PrescriptionLine> lines) {
    }

    public record PrescriptionLine(int lineNumber, String codePct, String dosage, int durationDays, int quantity) {
    }

    public record Cnam(
            ReferenceTables referenceTables,
            List<Provider> providers,
            List<String> wsSecurityUsers,
            List<Insured> insured,
            List<TestInsured> testInsured,
            String unknownIdentifiantUnique,
            List<CareSheet> careSheets,
            int nextCareSheetSequence) {
    }

    public record ReferenceTables(
            Rates rates,
            AnnualCeilings annualCeilings,
            Deadlines deadlines,
            KeyLetters keyLetters,
            List<Act> actCatalogue,
            List<ApciEntry> apciList,
            List<Medicine> medicines) {
    }

    public record Rates(
            LocalDate effectiveFrom,
            Map<String, Integer> percentByPrestationType,
            int apciPercent,
            List<String> outsideCeilingPrestationTypes) {
    }

    public record AnnualCeilings(LocalDate effectiveFrom, List<String> appliesToFilieres, List<CeilingBand> byDependants) {
    }

    /** {@code orMore} is only set on the last band ("4 dependants or more"). */
    public record CeilingBand(int dependants, long ceilingMillimes, Boolean orMore) {
    }

    public record Deadlines(int depotBulletinJours, int noteHonorairesTiersPayantJours) {
    }

    public record KeyLetters(LocalDate effectiveFrom, List<Letter> letters, List<KeBand> keBands, long keAbove90ValueMillimes) {
    }

    public record Letter(String code, String label, Long valueMillimes) {
    }

    public record KeBand(int from, int to, long flatFeeMillimes) {
    }

    public record Act(
            String code,
            String label,
            String prestationType,
            String keyLetter,
            BigDecimal coefficient,
            long tariffMillimes) {
    }

    public record ApciEntry(int code, String label) {
    }

    public record Medicine(
            String codePct,
            String brandName,
            String dci,
            String atcCode,
            String category,
            long publicPriceMillimes,
            long referenceTariffMillimes,
            boolean priorApprovalRequired) {
    }

    public record Provider(
            String codeConventionnel,
            String type,
            String name,
            String secteur,
            String specialty,
            boolean conventionne) {
    }

    public record Insured(
            String identifiantUnique,
            UUID patientId,
            String caisseAffiliation,
            String filiere,
            String codeMedecinFamille,
            boolean droitsOuverts,
            String motifFermeture,
            int dependants,
            Card carteSoins,
            Ceiling plafond,
            List<Apci> apciDecisions) {
    }

    /** Test insured without platform patient (fault demonstrations); identity is carried inline. */
    public record TestInsured(
            String identifiantUnique,
            String nom,
            String prenom,
            LocalDate dateNaissance,
            String sexe,
            String caisseAffiliation,
            String filiere,
            String codeMedecinFamille,
            boolean droitsOuverts,
            String motifFermeture,
            int dependants,
            Card carteSoins,
            Ceiling plafond,
            String expectedFault) {
    }

    public record Card(String numero, String couleur, LocalDate dateValidite) {
    }

    public record Ceiling(long ceilingMillimes, long consumedMillimes, long remainingMillimes) {
    }

    public record Apci(
            String numeroDecision,
            int codeAPCI,
            String diagnosticCIM10,
            LocalDate dateDebut,
            int dureeMois,
            String statut,
            String codeMedecinTraitant) {
    }

    public record CareSheet(
            String numeroBS,
            String identifiantUnique,
            LocalDate dateSoins,
            LocalDate dateDepot,
            String codeConventionnelPrestataire,
            String modePaiement,
            List<CareSheetAct> actes,
            long montantTotal,
            long partCNAM,
            long ticketModerateur,
            boolean horsPlafond,
            String statut,
            String motifRejet) {
    }

    public record CareSheetAct(String codeActe, String diagnosticCIM10, boolean lieAPCI) {
    }
}
