package tn.nabd.hub

import tn.nabd.hub.application.InsuredRecord
import tn.nabd.hub.application.PatientDirectory
import tn.nabd.hub.domain.AdjudicationLine
import tn.nabd.hub.domain.Allergy
import tn.nabd.hub.domain.AllergySeverity
import tn.nabd.hub.domain.AnnualCeiling
import tn.nabd.hub.domain.ApciDecision
import tn.nabd.hub.domain.ApciStatus
import tn.nabd.hub.domain.Beneficiary
import tn.nabd.hub.domain.BeneficiaryRole
import tn.nabd.hub.domain.BillingStatus
import tn.nabd.hub.domain.BusinessMessage
import tn.nabd.hub.domain.CareAct
import tn.nabd.hub.domain.CarePathway
import tn.nabd.hub.domain.CareSheet
import tn.nabd.hub.domain.CareSheetRequest
import tn.nabd.hub.domain.CareSheetSummary
import tn.nabd.hub.domain.Certification
import tn.nabd.hub.domain.CertifiedHistory
import tn.nabd.hub.domain.CnamErrorCode
import tn.nabd.hub.domain.Comparison
import tn.nabd.hub.domain.ComparisonOutcome
import tn.nabd.hub.domain.ComparisonRequest
import tn.nabd.hub.domain.CoverageCheckRequest
import tn.nabd.hub.domain.CoverageResult
import tn.nabd.hub.domain.CoverageStatus
import tn.nabd.hub.domain.Diagnosis
import tn.nabd.hub.domain.Guarantee
import tn.nabd.hub.domain.HistoryAct
import tn.nabd.hub.domain.HistoryRequest
import tn.nabd.hub.domain.KeyLetter
import tn.nabd.hub.domain.LineKind
import tn.nabd.hub.domain.MedicalHistoryEntry
import tn.nabd.hub.domain.MedicineCategory
import tn.nabd.hub.domain.MedicineLine
import tn.nabd.hub.domain.PatientRecord
import tn.nabd.hub.domain.PatientRecordRequest
import tn.nabd.hub.domain.PatientRef
import tn.nabd.hub.domain.PaymentMode
import tn.nabd.hub.domain.Prestation
import tn.nabd.hub.domain.PrestationItem
import tn.nabd.hub.domain.PrestationType
import tn.nabd.hub.domain.Sex
import tn.nabd.hub.domain.Treatment
import java.math.BigDecimal
import java.nio.file.Files
import java.nio.file.Path
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/** Shared test data: the fictitious patients of `contracts/seed/seed-data.yaml` and the contract examples. */
object Fixtures {

    val NOW: Instant = Instant.parse("2026-11-17T09:15:00Z")
    val CLOCK: Clock = Clock.fixed(NOW, ZoneOffset.UTC)

    const val AHMED = "0190a000-0000-7000-8000-000000000001"
    const val FATMA = "0190a000-0000-7000-8000-000000000002"
    const val MOHAMED = "0190a000-0000-7000-8000-000000000003"
    const val LEILA = "0190a000-0000-7000-8000-000000000004"
    const val SALMA = "0190a000-0000-7000-8000-000000000006"
    const val UNKNOWN_PATIENT = "0190a000-0000-7000-8000-0000000000ff"

    val contractsDir: Path = Path.of(System.getProperty("nabd.contracts.dir") ?: "../../contracts")

    fun wsdlExample(name: String): String = Files.readString(contractsDir.resolve("wsdl/examples/$name"))

    fun both(patientId: String) = PatientRef(patientId, "198765430" + patientId.last())

    /** In-memory patient directory with the six seeded patients. */
    val directory: PatientDirectory = object : PatientDirectory {
        private val records = listOf(
            InsuredRecord(AHMED, "1987654301", CarePathway.PUBLIC, "CNRPS", "CS-1987654301", "BLEUE", "0190a000-0000-7000-8001-000000000001"),
            InsuredRecord(FATMA, "1987654302", CarePathway.PRIVATE, "CNSS", "CS-1987654302", "JAUNE", "0190a000-0000-7000-8001-000000000002"),
            InsuredRecord(MOHAMED, "1987654303", CarePathway.PRIVATE, "CNSS", "CS-1987654303", "JAUNE", "0190a000-0000-7000-8001-000000000003"),
            InsuredRecord(LEILA, "1987654304", CarePathway.REIMBURSEMENT, "CNSS", "CS-1987654304", "VERTE", "0190a000-0000-7000-8001-000000000001"),
            InsuredRecord(SALMA, "1987654306", CarePathway.PUBLIC, "CNSS", "CS-1987654306", "BLEUE", "0190a000-0000-7000-8001-000000000003"),
        )

        override fun findByPatientId(patientId: String) = records.firstOrNull { it.patientId == patientId }
        override fun findByCnamIdentifier(cnamIdentifier: String) = records.firstOrNull { it.cnamIdentifier == cnamIdentifier }
    }

    val apciFatma = ApciDecision(
        "APCI-2024-0002", 11, "Insuffisance respiratoire chronique", "J44.9", LocalDate.parse("2024-09-01"), 36,
        ApciStatus.GRANTED, "CNV-MED-0002",
    )

    val certification = Certification("CNAM — Dossier Patient Informatisé (simulation Nabd)", Instant.parse("2026-11-17T09:15:03Z"), "CERT-2026-000042")

    val coverageRequest = CoverageCheckRequest(
        patient = both(FATMA),
        careDate = LocalDate.parse("2026-11-17"),
        providerCode = "CNV-ETB-0001",
        prestationType = PrestationType.CONSULTATION,
    )

    /** Translation of `contracts/wsdl/examples/verifierDroitsCNAM-response.xml`. */
    val coverageFatma = CoverageResult(
        patient = both(FATMA),
        status = CoverageStatus.COVERED,
        pathway = CarePathway.PRIVATE,
        familyDoctorCode = "CNV-MED-0003",
        cardValidUntil = LocalDate.parse("2026-12-31"),
        fiscalYear = 2026,
        ceiling = AnnualCeiling(450_000, 180_000),
        activeApci = listOf(apciFatma),
        prestationType = PrestationType.CONSULTATION,
        applicableRatePercent = 70,
        outsideCeiling = false,
        checkedAt = Instant.parse("2026-11-17T09:15:02Z"),
        fund = "CNSS",
        cardNumber = "CS-1987654302",
        cardColor = "JAUNE",
    )

    val careSheetRequest = CareSheetRequest(
        idempotencyKey = "0190a000-0000-7000-8005-000000000004",
        patient = both(LEILA),
        providerCode = "CNV-ETB-0001",
        careDate = LocalDate.parse("2026-11-17"),
        emergency = true,
        acts = listOf(
            CareAct("CS-URG", "Consultation spécialisée d'urgence", PrestationType.CONSULTATION, KeyLetter.CS, BigDecimal("1"), 45_000),
            CareAct("ECG", null, PrestationType.MEDICAL_ACT, KeyLetter.KE, BigDecimal("10"), 30_000, apciRelated = true),
        ),
        medicines = listOf(MedicineLine("PCTF000012", 2, stickerAttached = true, priorApprovalReference = "AP-2026-0007")),
        apciDecisionNumber = "APCI-2026-0004",
        paymentMode = PaymentMode.REIMBURSEMENT,
    )

    val careSheet = CareSheet(
        careSheetNumber = "BS-2026-000101",
        patient = both(LEILA),
        issuedAt = Instant.parse("2026-11-17T10:42:31Z"),
        totalMillimes = 75_000,
        cnamShareMillimes = 45_000,
        copaymentMillimes = 30_000,
        remainingAfterMillimes = 0,
        outsideCeiling = false,
        billingStatus = BillingStatus.ACCEPTED,
        lines = listOf(
            AdjudicationLine(LineKind.ACT, "CS-URG", PrestationType.CONSULTATION, 45_000, 45_000, 70, 31_500, 13_500, false),
            AdjudicationLine(LineKind.ACT, "ECG", PrestationType.MEDICAL_ACT, 30_000, 30_000, 80, 13_500, 16_500, false),
        ),
        senderReference = "0190a000-0000-7000-8005-000000000004",
    )

    val historyRequest = HistoryRequest(both(MOHAMED), LocalDate.parse("2026-01-01"), LocalDate.parse("2026-11-17"))

    val history = CertifiedHistory(
        patient = both(MOHAMED),
        from = LocalDate.parse("2026-01-01"),
        to = LocalDate.parse("2026-11-17"),
        acts = listOf(
            HistoryAct(LocalDate.parse("2026-03-12"), "C", "Consultation de médecine générale", PrestationType.CONSULTATION, KeyLetter.C, BigDecimal("1"), "CNV-MED-0003", "E11.9", "BS-2026-000005"),
            HistoryAct(LocalDate.parse("2026-09-03"), "BIO-HBA1C", "Hémoglobine glyquée", PrestationType.BIOLOGY, KeyLetter.B, BigDecimal("60"), "CNV-LAB-0001", null, "BS-2026-000006"),
        ),
        diagnoses = listOf(Diagnosis("E11.9", "Diabète sucré de type 2", LocalDate.parse("2019-04-11"), true)),
        careSheets = listOf(
            CareSheetSummary("BS-2026-000005", LocalDate.parse("2026-03-12"), LocalDate.parse("2026-03-20"), "CNV-MED-0003", 30_000, 30_000, 0, true, BillingStatus.ACCEPTED),
            CareSheetSummary("BS-2026-000006", LocalDate.parse("2026-09-03"), LocalDate.parse("2026-09-10"), "CNV-LAB-0001", 16_800, 0, 16_800, false, BillingStatus.REJECTED, CnamErrorCode.DELAI_DEPOT_DEPASSE),
        ),
        apciDecisions = listOf(
            ApciDecision("APCI-2025-0003", 1, "Diabète", "E11.9", LocalDate.parse("2025-06-01"), 36, ApciStatus.GRANTED, "CNV-MED-0003"),
        ),
        fiscalYear = 2026,
        ceiling = AnnualCeiling(900_000, 412_500),
        certification = certification,
    )

    val comparisonRequest = ComparisonRequest(
        patient = both(FATMA),
        a = Prestation("Consultation spécialiste", PrestationType.CONSULTATION, PrestationItem.Act(KeyLetter.CS, BigDecimal("1")), 45_000),
        b = Prestation("Médicament essentiel", PrestationType.MEDICINE_E, PrestationItem.Medicine("PCTF000004", 2), 24_600, apciRelated = true),
    )

    val comparison = Comparison(
        patient = both(FATMA),
        pathway = CarePathway.PRIVATE,
        a = Guarantee("Consultation spécialiste", PrestationType.CONSULTATION, 45_000, 70, 45_000, 31_500, 13_500, false, false),
        b = Guarantee("Médicament essentiel", PrestationType.MEDICINE_E, 24_600, 100, 24_600, 24_600, 0, true, false),
        moreAdvantageous = ComparisonOutcome.B,
    )

    val recordRequest = PatientRecordRequest(both(AHMED))

    val record = PatientRecord(
        patient = both(AHMED),
        familyName = "Ben Salah",
        givenName = "Ahmed",
        birthDate = LocalDate.parse("1959-03-14"),
        sex = Sex.MALE,
        bloodGroup = "A+",
        history = listOf(
            MedicalHistoryEntry("I50.9", "Insuffisance cardiaque", LocalDate.parse("2024-11-08"), true),
            MedicalHistoryEntry("K35.8", "Appendicite aiguë", null, false),
        ),
        allergies = listOf(
            Allergy("Pénicilline", "Éruption cutanée généralisée", AllergySeverity.SEVERE),
            Allergy("Pollen", null, AllergySeverity.MODERATE),
        ),
        treatments = listOf(
            Treatment("PCTF000001", "Cardiobis 5 mg", "Bisoprolol", "C07AB07", MedicineCategory.V, "1 comprimé le matin", LocalDate.parse("2024-11-10")),
        ),
        apciDecisions = listOf(
            ApciDecision("APCI-2025-0001", 7, "Insuffisance cardiaque", "I50.9", LocalDate.parse("2025-03-01"), 36, ApciStatus.GRANTED, "CNV-MED-0001"),
        ),
        updatedAt = Instant.parse("2026-11-10T08:00:00Z"),
        certification = certification,
        attendingPractitionerId = "0190a000-0000-7000-8001-000000000001",
    )

    val spouseBeneficiary = Beneficiary(BeneficiaryRole.SPOUSE, 0)

    /** One sample of each of the ten business messages, fully identified (platform id + CNAM identifier). */
    val allMessages: List<BusinessMessage> = listOf(
        coverageRequest, coverageFatma, careSheetRequest, careSheet, historyRequest, history,
        comparisonRequest, comparison, recordRequest, record,
    )
}
