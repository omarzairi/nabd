package tn.nabd.hub.domain

import java.math.BigDecimal
import java.time.Instant
import java.time.LocalDate

/**
 * Typed, protocol-neutral view of the business messages. Every protocol adapter (SOAP/JAXB, gRPC/Protobuf, JSON)
 * maps to and from these classes only; their interchange form between Camel routes is the canonical FHIR R5
 * resource (see `tn.nabd.hub.fhir`). Amounts are integer millimes (TND × 1000).
 */
sealed interface BusinessMessage {
    val patient: PatientRef
}

/**
 * A patient is known by its platform id (modern side) and/or its CNAM unique identifier (legacy side).
 * The Content Enricher completes whichever half is missing from the patient directory.
 */
data class PatientRef(val patientId: String? = null, val cnamIdentifier: String? = null) {
    fun requirePatientId(): String =
        patientId ?: throw UntranslatableMessageException("Identifiant plateforme du patient manquant.")

    fun requireCnamIdentifier(): String =
        cnamIdentifier ?: throw UntranslatableMessageException("Identifiant unique CNAM du patient manquant.")
}

data class Beneficiary(val role: BeneficiaryRole = BeneficiaryRole.INSURED, val rank: Int = 0) {
    val isInsuredHimself: Boolean get() = role == BeneficiaryRole.INSURED && rank == 0
}

/** Invariant: remaining = ceiling − consumed. */
data class AnnualCeiling(val ceilingMillimes: Long, val consumedMillimes: Long) {
    val remainingMillimes: Long get() = ceilingMillimes - consumedMillimes
}

data class ApciDecision(
    val decisionNumber: String,
    val apciCode: Int,
    val label: String,
    val icd10Code: String,
    val startDate: LocalDate,
    val durationMonths: Int,
    val status: ApciStatus,
    val treatingDoctorCode: String,
)

data class Certification(val certifiedBy: String, val certifiedAt: Instant, val reference: String)

// --- CheckCoverage ---------------------------------------------------------------------------------------------------

data class CoverageCheckRequest(
    override val patient: PatientRef,
    val careDate: LocalDate,
    val providerCode: String,
    val prestationType: PrestationType,
    val beneficiary: Beneficiary = Beneficiary(),
) : BusinessMessage

data class CoverageResult(
    override val patient: PatientRef,
    val status: CoverageStatus,
    val closureReason: ClosureReason? = null,
    val pathway: CarePathway? = null,
    val familyDoctorCode: String? = null,
    val cardValidUntil: LocalDate? = null,
    val fiscalYear: Int? = null,
    val ceiling: AnnualCeiling? = null,
    val activeApci: List<ApciDecision> = emptyList(),
    val prestationType: PrestationType? = null,
    val applicableRatePercent: Int? = null,
    val outsideCeiling: Boolean = false,
    val checkedAt: Instant,
    /** CNAM error code behind a CLOSED / UNKNOWN status (shown in FHIR `error.code`). */
    val cnamErrorCode: CnamErrorCode? = null,
    // Details only the legacy side carries (kept by the canonical model, absent from the gRPC API).
    val beneficiary: Beneficiary = Beneficiary(),
    val fund: String? = null,
    val cardNumber: String? = null,
    val cardColor: String? = null,
) : BusinessMessage

// --- IssueCareSheet --------------------------------------------------------------------------------------------------

data class CareAct(
    val actCode: String,
    val label: String? = null,
    val prestationType: PrestationType,
    val keyLetter: KeyLetter,
    val coefficient: BigDecimal,
    val feeMillimes: Long,
    val apciRelated: Boolean = false,
)

data class MedicineLine(
    val pctCode: String,
    val quantity: Int,
    val stickerAttached: Boolean,
    val priorApprovalReference: String? = null,
    val apciRelated: Boolean = false,
)

data class CareSheetRequest(
    val idempotencyKey: String,
    override val patient: PatientRef,
    val providerCode: String,
    val careDate: LocalDate,
    val emergency: Boolean,
    val acts: List<CareAct> = emptyList(),
    val medicines: List<MedicineLine> = emptyList(),
    val apciDecisionNumber: String? = null,
    /** Filing date (`dateDepot`); defaults to the care date when the source does not carry it. */
    val filingDate: LocalDate = careDate,
    val beneficiary: Beneficiary = Beneficiary(),
    /** Deduced from the care pathway by the Content Enricher when absent. */
    val paymentMode: PaymentMode? = null,
    val referredByFamilyDoctor: Boolean = false,
) : BusinessMessage

/** Invariant: cnamShare + outOfPocket = billed. */
data class AdjudicationLine(
    val kind: LineKind,
    val code: String,
    val prestationType: PrestationType,
    val billedMillimes: Long,
    val reimbursementBaseMillimes: Long,
    val ratePercent: Int,
    val cnamShareMillimes: Long,
    val outOfPocketMillimes: Long,
    val outsideCeiling: Boolean,
)

/** Invariant: total = cnamShare + copayment. */
data class CareSheet(
    val careSheetNumber: String?,
    override val patient: PatientRef,
    val issuedAt: Instant,
    val totalMillimes: Long,
    val cnamShareMillimes: Long,
    val copaymentMillimes: Long,
    val remainingAfterMillimes: Long? = null,
    val outsideCeiling: Boolean = false,
    val billingStatus: BillingStatus,
    val lines: List<AdjudicationLine> = emptyList(),
    /** Certified XML document signed by the CNAM (enveloped XMLDSig), exactly as received. */
    val signedDocument: String? = null,
    val signatureVerified: Boolean = false,
    val senderReference: String? = null,
    val rejectionReason: CnamErrorCode? = null,
) : BusinessMessage

// --- GetCertifiedHistory ---------------------------------------------------------------------------------------------

data class HistoryRequest(override val patient: PatientRef, val from: LocalDate, val to: LocalDate) : BusinessMessage

data class HistoryAct(
    val actDate: LocalDate,
    val actCode: String,
    val label: String,
    val prestationType: PrestationType,
    val keyLetter: KeyLetter,
    val coefficient: BigDecimal,
    val providerCode: String,
    val icd10Code: String? = null,
    val careSheetNumber: String,
)

data class Diagnosis(val icd10Code: String, val label: String, val diagnosedOn: LocalDate, val apci: Boolean)

data class CareSheetSummary(
    val careSheetNumber: String,
    val careDate: LocalDate,
    val filedOn: LocalDate,
    val providerCode: String,
    val totalMillimes: Long,
    val cnamShareMillimes: Long,
    val copaymentMillimes: Long,
    val outsideCeiling: Boolean,
    val billingStatus: BillingStatus,
    val rejectionReason: CnamErrorCode? = null,
)

data class CertifiedHistory(
    override val patient: PatientRef,
    val from: LocalDate,
    val to: LocalDate,
    val acts: List<HistoryAct> = emptyList(),
    val diagnoses: List<Diagnosis> = emptyList(),
    val careSheets: List<CareSheetSummary> = emptyList(),
    val apciDecisions: List<ApciDecision> = emptyList(),
    val fiscalYear: Int,
    val ceiling: AnnualCeiling? = null,
    val certification: Certification,
) : BusinessMessage

// --- ComparePrestations ----------------------------------------------------------------------------------------------

sealed interface PrestationItem {
    data class Act(val keyLetter: KeyLetter, val coefficient: BigDecimal) : PrestationItem
    data class Medicine(val pctCode: String, val quantity: Int) : PrestationItem
}

data class Prestation(
    val label: String? = null,
    val prestationType: PrestationType,
    val item: PrestationItem,
    val billedMillimes: Long,
    val apciRelated: Boolean = false,
)

data class ComparisonRequest(override val patient: PatientRef, val a: Prestation, val b: Prestation) : BusinessMessage

/** Invariant: cnamShare + outOfPocket = billed. */
data class Guarantee(
    val label: String? = null,
    val prestationType: PrestationType,
    val billedMillimes: Long,
    val ratePercent: Int,
    val reimbursementBaseMillimes: Long,
    val cnamShareMillimes: Long,
    val outOfPocketMillimes: Long,
    val outsideCeiling: Boolean,
    val cappedByCeiling: Boolean,
)

data class Comparison(
    override val patient: PatientRef,
    val pathway: CarePathway,
    val a: Guarantee,
    val b: Guarantee,
    val moreAdvantageous: ComparisonOutcome,
) : BusinessMessage {
    val cnamShareDeltaMillimes: Long get() = a.cnamShareMillimes - b.cnamShareMillimes
    val outOfPocketDeltaMillimes: Long get() = a.outOfPocketMillimes - b.outOfPocketMillimes
}

// --- GetPatientRecord ------------------------------------------------------------------------------------------------

data class PatientRecordRequest(override val patient: PatientRef) : BusinessMessage

data class MedicalHistoryEntry(val icd10Code: String, val label: String, val since: LocalDate?, val active: Boolean)

data class Allergy(val substance: String, val reaction: String?, val severity: AllergySeverity)

data class Treatment(
    val pctCode: String,
    val brandName: String,
    val dci: String,
    val atcCode: String? = null,
    val category: MedicineCategory,
    val dosage: String,
    val since: LocalDate,
)

data class PatientRecord(
    override val patient: PatientRef,
    val familyName: String,
    val givenName: String,
    val birthDate: LocalDate,
    val sex: Sex,
    val bloodGroup: String? = null,
    val history: List<MedicalHistoryEntry> = emptyList(),
    val allergies: List<Allergy> = emptyList(),
    val treatments: List<Treatment> = emptyList(),
    val apciDecisions: List<ApciDecision> = emptyList(),
    val updatedAt: Instant,
    val certification: Certification,
    /** Attending practitioner known to the platform (added by the Content Enricher). */
    val attendingPractitionerId: String? = null,
) : BusinessMessage
