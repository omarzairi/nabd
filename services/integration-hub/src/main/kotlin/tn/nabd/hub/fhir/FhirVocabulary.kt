package tn.nabd.hub.fhir

import org.hl7.fhir.r5.model.BooleanType
import org.hl7.fhir.r5.model.CodeType
import org.hl7.fhir.r5.model.CodeableConcept
import org.hl7.fhir.r5.model.Coding
import org.hl7.fhir.r5.model.DataType
import org.hl7.fhir.r5.model.DateTimeType
import org.hl7.fhir.r5.model.DateType
import org.hl7.fhir.r5.model.DomainResource
import org.hl7.fhir.r5.model.Element
import org.hl7.fhir.r5.model.Identifier
import org.hl7.fhir.r5.model.InstantType
import org.hl7.fhir.r5.model.Money
import org.hl7.fhir.r5.model.Period
import org.hl7.fhir.r5.model.Reference
import org.hl7.fhir.r5.model.Resource
import tn.nabd.hub.domain.ApciDecision
import tn.nabd.hub.domain.ApciStatus
import tn.nabd.hub.domain.Beneficiary
import tn.nabd.hub.domain.BeneficiaryRole
import tn.nabd.hub.domain.PatientRef
import tn.nabd.hub.domain.UntranslatableMessageException
import tn.nabd.hub.domain.fromCnamCode
import java.math.BigDecimal
import java.time.Instant
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/** Coding systems and identifier namespaces of the canonical model (contracts/fhir/mapping-cnam.md §2). */
object NabdSystems {
    const val PATIENT_ID = "https://nabd.tn/fhir/sid/patient-id"
    const val CNAM_IDENTIFIER = "https://nabd.tn/fhir/sid/cnam-identifiant-unique"
    const val PROVIDER_CODE = "https://nabd.tn/fhir/sid/cnam-code-conventionnel"
    const val CARE_SHEET_NUMBER = "https://nabd.tn/fhir/sid/cnam-numero-bs"
    const val APCI_DECISION = "https://nabd.tn/fhir/sid/cnam-decision-apci"
    const val INTERVENTION_ID = "https://nabd.tn/fhir/sid/intervention-id"
    const val CARE_CARD = "https://nabd.tn/fhir/sid/cnam-carte-soins"
    const val CERTIFICATION_REFERENCE = "https://nabd.tn/fhir/sid/cnam-reference-certification"
    const val COMPARED_PRESTATION = "https://nabd.tn/fhir/sid/prestation-comparee"

    const val PATHWAY = "https://nabd.tn/fhir/CodeSystem/cnam-filiere"
    const val FUND = "https://nabd.tn/fhir/CodeSystem/cnam-caisse-affiliation"
    const val PRESTATION_TYPE = "https://nabd.tn/fhir/CodeSystem/cnam-type-prestation"
    const val KEY_LETTER = "https://nabd.tn/fhir/CodeSystem/cnam-lettre-cle"
    const val ACT = "https://nabd.tn/fhir/CodeSystem/cnam-acte"
    const val APCI = "https://nabd.tn/fhir/CodeSystem/cnam-apci"
    const val MEDICINE_CATEGORY = "https://nabd.tn/fhir/CodeSystem/cnam-categorie-medicament"
    const val ERROR_CODE = "https://nabd.tn/fhir/CodeSystem/cnam-code-erreur"
    const val BENEFICIARY_ROLE = "https://nabd.tn/fhir/CodeSystem/cnam-qualite"
    const val CONDITION_KIND = "https://nabd.tn/fhir/CodeSystem/condition-kind"
    const val SUPPORTING_INFO = "https://nabd.tn/fhir/CodeSystem/claim-supporting-info"

    const val PCT = "urn:tn:pct"
    const val ATC = "http://www.whocc.no/atc"
    const val ICD10 = "http://hl7.org/fhir/sid/icd-10"
    const val LOINC = "http://loinc.org"
    const val SIGNATURE_TYPE = "urn:iso-astm:E1762-95:2013"

    const val CLAIM_TYPE = "http://terminology.hl7.org/CodeSystem/claim-type"
    const val PROCESS_PRIORITY = "http://terminology.hl7.org/CodeSystem/processpriority"
    const val PAYEE_TYPE = "http://terminology.hl7.org/CodeSystem/payeetype"
    const val ADJUDICATION = "http://terminology.hl7.org/CodeSystem/adjudication"
    const val BENEFIT_TYPE = "http://terminology.hl7.org/CodeSystem/benefit-type"
    const val BENEFIT_TERM = "http://terminology.hl7.org/CodeSystem/benefit-term"
    const val PAYMENT_TYPE = "http://terminology.hl7.org/CodeSystem/ex-paymenttype"
    const val COVERAGE_CLASS = "http://terminology.hl7.org/CodeSystem/coverage-class"
    const val CONDITION_CLINICAL = "http://terminology.hl7.org/CodeSystem/condition-clinical"
}

/** Extensions of the canonical model, for CNAM notions FHIR R5 has no element for. */
object NabdExtensions {
    private const val BASE = "https://nabd.tn/fhir/StructureDefinition"
    const val FAMILY_DOCTOR = "$BASE/cnam-medecin-famille"
    const val OUTSIDE_CEILING = "$BASE/cnam-hors-plafond"
    const val REMAINING_AFTER = "$BASE/cnam-reliquat-apres"
    const val MEDICINE_CATEGORY = "$BASE/cnam-categorie-medicament"
    const val CARD_COLOR = "$BASE/cnam-couleur-carte"
    const val CLOSURE_REASON = "$BASE/cnam-motif-fermeture"
    const val ACTIVE_APCI = "$BASE/cnam-apci-active"
    const val APCI_DURATION_MONTHS = "$BASE/cnam-apci-duree-mois"
    const val APCI_STATUS = "$BASE/cnam-apci-statut"
    const val TREATING_DOCTOR = "$BASE/cnam-medecin-traitant"
    const val APCI_RELATED = "$BASE/cnam-lie-apci"
    const val STICKER_ATTACHED = "$BASE/cnam-vignette-jointe"
    const val PRIOR_APPROVAL = "$BASE/cnam-accord-prealable"
    const val REFERRED_BY_FAMILY_DOCTOR = "$BASE/cnam-oriente-par-medecin-famille"
    const val LINE_KIND = "$BASE/cnam-type-ligne"
    const val LINE_CODE = "$BASE/cnam-code-ligne"
    const val PRESTATION_TYPE = "$BASE/cnam-type-prestation"
    const val SIGNATURE = "$BASE/cnam-signature"
    const val SIGNATURE_VERIFIED = "$BASE/cnam-signature-verifiee"
    const val REJECTION_REASON = "$BASE/cnam-motif-rejet"
    const val PROVIDER = "$BASE/cnam-prestataire"
    const val CEILING = "$BASE/cnam-plafond-annuel"
    const val CEILING_CONSUMED = "$BASE/cnam-plafond-consomme"
    const val PATHWAY = "$BASE/cnam-filiere"
    const val MORE_ADVANTAGEOUS = "$BASE/cnam-plus-avantageuse"
    const val CAPPED_BY_CEILING = "$BASE/cnam-plafonne-par-reliquat"
    const val ALLERGY_SEVERITY = "$BASE/cnam-severite-allergie"
}

const val INSURER_DISPLAY = "CNAM (simulation Nabd)"
const val FHIR_BASE_URL = "https://nabd.tn/fhir"

// --- Money (ruling R8): FHIR carries decimal TND with 3 decimals, everything else integer millimes -------------------

fun money(millimes: Long): Money = Money().setValue(BigDecimal.valueOf(millimes, 3)).setCurrency("TND")

fun Money.toMillimes(): Long {
    if (hasCurrency() && currency != "TND") {
        throw UntranslatableMessageException("Devise non prise en charge : « $currency » (TND attendu).")
    }
    return try {
        value.movePointRight(3).longValueExact()
    } catch (e: ArithmeticException) {
        throw UntranslatableMessageException("Montant « $value » : plus de 3 décimales (millimes).", e)
    }
}

// --- Codings ---------------------------------------------------------------------------------------------------------

fun concept(system: String?, code: String, display: String? = null): CodeableConcept =
    CodeableConcept().addCoding(Coding(system, code, display))

fun CodeableConcept.codeOf(system: String): String? = coding.firstOrNull { it.system == system }?.code

/** Code of the first coding, whatever its system (the contract examples often omit the HL7 system). */
fun CodeableConcept.anyCode(): String? = coding.firstOrNull { it.hasCode() }?.code

fun identifier(system: String, value: String): Identifier = Identifier().setSystem(system).setValue(value)

fun identifierReference(system: String, value: String): Reference = Reference().setIdentifier(identifier(system, value))

fun List<Identifier>.valueOf(system: String): String? = firstOrNull { it.system == system }?.value

// --- Dates -----------------------------------------------------------------------------------------------------------

fun date(value: LocalDate): DateType = DateType(value.toString())

fun dateTime(value: LocalDate): DateTimeType = DateTimeType(value.toString())

fun dateTime(value: Instant): DateTimeType = DateTimeType(value.truncatedTo(ChronoUnit.MILLIS).toString())

fun instant(value: Instant): InstantType = InstantType(value.truncatedTo(ChronoUnit.MILLIS).toString())

fun DateType.toLocalDate(): LocalDate = LocalDate.parse(valueAsString.take(10))

fun DateTimeType.toLocalDate(): LocalDate = LocalDate.parse(valueAsString.take(10))

fun DateTimeType.toInstant(): Instant = value.toInstant()

fun dayPeriod(day: LocalDate): Period = Period().setStartElement(dateTime(day)).setEndElement(dateTime(day))

fun yearPeriod(year: Int): Period =
    Period().setStartElement(DateTimeType("$year-01-01")).setEndElement(DateTimeType("$year-12-31"))

// --- Extensions ------------------------------------------------------------------------------------------------------

fun Element.ext(url: String): DataType? = getExtensionByUrl(url)?.value

fun DomainResource.ext(url: String): DataType? = getExtensionByUrl(url)?.value

fun DataType?.asBoolean(): Boolean = (this as? BooleanType)?.booleanValue() ?: false

fun DataType?.asCode(): String? = (this as? CodeType)?.value

fun flag(value: Boolean): BooleanType = BooleanType(value)

// --- Patient references ----------------------------------------------------------------------------------------------

fun patientReference(patient: PatientRef): Reference = Reference().apply {
    patient.patientId?.let { reference = "Patient/$it" }
    patient.cnamIdentifier?.let { identifier = identifier(NabdSystems.CNAM_IDENTIFIER, it) }
    if (patient.patientId == null && patient.cnamIdentifier == null) display = "Patient inconnu"
}

fun Reference.toPatientRef(): PatientRef = PatientRef(
    patientId = if (hasReference()) reference.substringAfterLast("Patient/", "").ifBlank { null } else null,
    cnamIdentifier = if (hasIdentifier() && (!identifier.hasSystem() || identifier.system == NabdSystems.CNAM_IDENTIFIER)) {
        identifier.value
    } else {
        null
    },
)

/** Resolves a `#id` reference among the contained resources (works for parsed and for freshly built resources). */
fun DomainResource.containedOf(reference: Reference): Resource? {
    (reference.resource as? Resource)?.let { return it }
    val localId = reference.reference?.removePrefix("#") ?: return null
    return contained.firstOrNull { it.idElement.idPart?.removePrefix("#") == localId }
}

// --- Fragments shared by several resources ---------------------------------------------------------------------------

/** `Coverage.relationship` + `Coverage.dependent` carry the CNAM beneficiary (qualité, rang). */
fun org.hl7.fhir.r5.model.Coverage.setBeneficiaryDetails(beneficiary: Beneficiary) {
    if (beneficiary.isInsuredHimself) return
    relationship = concept(NabdSystems.BENEFICIARY_ROLE, beneficiary.role.cnamCode)
    dependent = beneficiary.rank.toString()
}

fun org.hl7.fhir.r5.model.Coverage.beneficiaryDetails(): Beneficiary {
    val role = relationship.codeOf(NabdSystems.BENEFICIARY_ROLE)?.let { fromCnamCode<BeneficiaryRole>(it) }
    return Beneficiary(role ?: BeneficiaryRole.INSURED, dependent?.toIntOrNull() ?: 0)
}

fun minimalCoverage(patient: PatientRef, localId: String = "coverage"): org.hl7.fhir.r5.model.Coverage =
    org.hl7.fhir.r5.model.Coverage().apply {
        id = localId
        status = org.hl7.fhir.r5.model.Enumerations.FinancialResourceStatusCodes.ACTIVE
        kind = org.hl7.fhir.r5.model.Coverage.Kind.INSURANCE
        beneficiary = patientReference(patient)
    }

/** An APCI decision is a `Condition` (ICD-10 + APCI code) carrying the decision number, duration and status. */
fun apciCondition(decision: ApciDecision, patient: PatientRef): org.hl7.fhir.r5.model.Condition =
    org.hl7.fhir.r5.model.Condition().apply {
        addIdentifier(identifier(NabdSystems.APCI_DECISION, decision.decisionNumber))
        clinicalStatus = concept(NabdSystems.CONDITION_CLINICAL, "active")
        addCategory(concept(NabdSystems.CONDITION_KIND, ConditionKind.APCI_DECISION))
        code = CodeableConcept()
            .addCoding(Coding(NabdSystems.ICD10, decision.icd10Code, null))
            .addCoding(Coding(NabdSystems.APCI, decision.apciCode.toString(), decision.label))
            .setText(decision.label)
        subject = patientReference(patient)
        onset = dateTime(decision.startDate)
        addExtension(NabdExtensions.APCI_DURATION_MONTHS, org.hl7.fhir.r5.model.PositiveIntType(decision.durationMonths))
        addExtension(NabdExtensions.APCI_STATUS, CodeType(decision.status.cnamCode))
        addExtension(NabdExtensions.TREATING_DOCTOR, identifier(NabdSystems.PROVIDER_CODE, decision.treatingDoctorCode))
    }

fun org.hl7.fhir.r5.model.Condition.toApciDecision(): ApciDecision {
    val apci = code.coding.firstOrNull { it.system == NabdSystems.APCI }
        ?: throw UntranslatableMessageException("Condition APCI sans code APCI.")
    return ApciDecision(
        decisionNumber = identifier.valueOf(NabdSystems.APCI_DECISION)
            ?: throw UntranslatableMessageException("Condition APCI sans numéro de décision."),
        apciCode = apci.code.toInt(),
        label = apci.display ?: code.text ?: "",
        icd10Code = code.codeOf(NabdSystems.ICD10) ?: throw UntranslatableMessageException("Condition APCI sans code CIM-10."),
        startDate = onsetDateTimeType.toLocalDate(),
        durationMonths = (ext(NabdExtensions.APCI_DURATION_MONTHS) as? org.hl7.fhir.r5.model.IntegerType)?.value ?: 0,
        status = fromCnamCode<ApciStatus>(ext(NabdExtensions.APCI_STATUS).asCode() ?: ApciStatus.GRANTED.cnamCode),
        treatingDoctorCode = (ext(NabdExtensions.TREATING_DOCTOR) as? Identifier)?.value ?: "",
    )
}

object ConditionKind {
    const val APCI_DECISION = "apci-decision"
    const val APCI = "apci"
    const val DIAGNOSIS = "diagnostic"
    const val HISTORY = "antecedent"
}

fun org.hl7.fhir.r5.model.Condition.isKind(kind: String): Boolean =
    category.any { it.codeOf(NabdSystems.CONDITION_KIND) == kind }
