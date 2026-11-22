package tn.nabd.hub.fhir

import org.hl7.fhir.r5.model.CodeType
import org.hl7.fhir.r5.model.Condition
import org.hl7.fhir.r5.model.Coverage
import org.hl7.fhir.r5.model.CoverageEligibilityRequest
import org.hl7.fhir.r5.model.CoverageEligibilityRequest.EligibilityRequestPurpose
import org.hl7.fhir.r5.model.CoverageEligibilityResponse
import org.hl7.fhir.r5.model.CoverageEligibilityResponse.EligibilityOutcome
import org.hl7.fhir.r5.model.CoverageEligibilityResponse.EligibilityResponsePurpose
import org.hl7.fhir.r5.model.Enumerations.FinancialResourceStatusCodes
import org.hl7.fhir.r5.model.Identifier
import org.hl7.fhir.r5.model.Money
import org.hl7.fhir.r5.model.Reference
import org.hl7.fhir.r5.model.UnsignedIntType
import tn.nabd.hub.domain.AnnualCeiling
import tn.nabd.hub.domain.Beneficiary
import tn.nabd.hub.domain.CarePathway
import tn.nabd.hub.domain.ClosureReason
import tn.nabd.hub.domain.CnamErrorCode
import tn.nabd.hub.domain.CoverageCheckRequest
import tn.nabd.hub.domain.CoverageResult
import tn.nabd.hub.domain.CoverageStatus
import tn.nabd.hub.domain.InvalidRequestException
import tn.nabd.hub.domain.PrestationType
import tn.nabd.hub.domain.fromCnamCode
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/**
 * Canonical Data Model — `verifierDroitsCNAM` ↔ `CoverageEligibilityRequest` / `CoverageEligibilityResponse`
 * (contracts/fhir/mapping-cnam.md §3).
 */
internal object EligibilityFhirMapper {

    /** Default provider when the FHIR request names none: the Nabd hospital (OpenAPI contract). */
    const val DEFAULT_PROVIDER_CODE = "CNV-ETB-0001"
    private const val COVERAGE_ID = "coverage"
    private val TUNIS: ZoneId = ZoneId.of("Africa/Tunis")

    fun toFhir(request: CoverageCheckRequest, now: Instant): CoverageEligibilityRequest =
        CoverageEligibilityRequest().apply {
            status = FinancialResourceStatusCodes.ACTIVE
            addPurpose(EligibilityRequestPurpose.VALIDATION)
            addPurpose(EligibilityRequestPurpose.BENEFITS)
            patient = patientReference(request.patient)
            serviced = date(request.careDate)
            createdElement = dateTime(now)
            provider = identifierReference(NabdSystems.PROVIDER_CODE, request.providerCode)
            insurer = Reference().setDisplay(INSURER_DISPLAY)
            addItem().category = concept(NabdSystems.PRESTATION_TYPE, request.prestationType.cnamCode)
            if (!request.beneficiary.isInsuredHimself) {
                addContained(minimalCoverage(request.patient, COVERAGE_ID).apply { setBeneficiaryDetails(request.beneficiary) })
                addInsurance().coverage = Reference("#$COVERAGE_ID")
            }
        }

    fun fromFhir(resource: CoverageEligibilityRequest, now: Instant): CoverageCheckRequest {
        if (!resource.hasPatient() || (!resource.patient.hasReference() && !resource.patient.hasIdentifier())) {
            throw InvalidRequestException("L'élément patient.reference est obligatoire.")
        }
        val category = resource.item.firstOrNull()?.category
        val coverage = resource.insurance.firstOrNull()?.coverage?.let { resource.containedOf(it) } as? Coverage
        return CoverageCheckRequest(
            patient = resource.patient.toPatientRef(),
            careDate = if (resource.hasServicedDateType()) resource.servicedDateType.toLocalDate() else LocalDate.ofInstant(now, TUNIS),
            providerCode = resource.provider.identifier.value ?: DEFAULT_PROVIDER_CODE,
            prestationType = (category?.codeOf(NabdSystems.PRESTATION_TYPE) ?: category?.anyCode())
                ?.let { code -> PrestationType.entries.firstOrNull { it.cnamCode == code } ?: throw InvalidRequestException("Type de prestation inconnu : « $code ».") }
                ?: PrestationType.CONSULTATION,
            beneficiary = coverage?.beneficiaryDetails() ?: Beneficiary(),
        )
    }

    fun toFhir(result: CoverageResult): CoverageEligibilityResponse = CoverageEligibilityResponse().apply {
        status = FinancialResourceStatusCodes.ACTIVE
        addPurpose(EligibilityResponsePurpose.VALIDATION)
        addPurpose(EligibilityResponsePurpose.BENEFITS)
        patient = patientReference(result.patient)
        createdElement = dateTime(result.checkedAt)
        request = Reference().setDisplay("verifierDroitsCNAM")
        insurer = Reference().setDisplay(INSURER_DISPLAY)
        outcome = if (result.status == CoverageStatus.UNKNOWN) EligibilityOutcome.ERROR else EligibilityOutcome.COMPLETE
        disposition(result)?.let { disposition = it }
        result.cnamErrorCode?.let { addError().code = concept(NabdSystems.ERROR_CODE, it.name) }
        if (result.status == CoverageStatus.UNKNOWN) return@apply

        addContained(coverageOf(result))
        val insurance = addInsurance()
        insurance.coverage = Reference("#$COVERAGE_ID")
        insurance.inforce = result.status == CoverageStatus.COVERED
        result.closureReason?.let { insurance.addExtension(NabdExtensions.CLOSURE_REASON, CodeType(it.cnamCode)) }
        result.fiscalYear?.let { insurance.benefitPeriod = yearPeriod(it) }
        result.prestationType?.let { type ->
            insurance.addItem().apply {
                category = concept(NabdSystems.PRESTATION_TYPE, type.cnamCode)
                excluded = false
                result.ceiling?.let { ceiling ->
                    term = concept(NabdSystems.BENEFIT_TERM, "annual")
                    addBenefit().apply {
                        this.type = concept(NabdSystems.BENEFIT_TYPE, "benefit")
                        allowed = money(ceiling.ceilingMillimes)
                        used = money(ceiling.consumedMillimes)
                    }
                }
                result.applicableRatePercent?.let { rate ->
                    addBenefit().apply {
                        this.type = concept(NabdSystems.BENEFIT_TYPE, "copay-percent")
                        allowed = UnsignedIntType(100 - rate)
                    }
                }
                addExtension(NabdExtensions.OUTSIDE_CEILING, flag(result.outsideCeiling))
            }
        }
        // Active APCI decisions: contained Conditions + one fully covered, outside-ceiling item each.
        result.activeApci.forEachIndexed { index, decision ->
            val localId = "apci-${index + 1}"
            addContained(apciCondition(decision, result.patient).apply { id = localId })
            insurance.addExtension(NabdExtensions.ACTIVE_APCI, Reference("#$localId"))
            insurance.addItem().apply {
                category = concept(NabdSystems.APCI, decision.apciCode.toString(), decision.label)
                excluded = false
                addBenefit().apply {
                    type = concept(NabdSystems.BENEFIT_TYPE, "copay-percent")
                    allowed = UnsignedIntType(0)
                }
                addExtension(NabdExtensions.OUTSIDE_CEILING, flag(true))
            }
        }
    }

    private fun disposition(result: CoverageResult): String? = when (result.status) {
        CoverageStatus.COVERED -> null
        CoverageStatus.UNKNOWN -> "Assuré inconnu de la CNAM"
        CoverageStatus.CLOSED -> when (result.closureReason) {
            ClosureReason.CARD_EXPIRED -> "Carte de soins expirée"
            null -> "Droits fermés"
            else -> "Droits fermés : ${result.closureReason.cnamCode}"
        }
    }

    private fun coverageOf(result: CoverageResult): Coverage = minimalCoverage(result.patient, COVERAGE_ID).apply {
        setBeneficiaryDetails(result.beneficiary)
        result.cardNumber?.let { addIdentifier(identifier(NabdSystems.CARE_CARD, it)) }
        result.cardValidUntil?.let { period.endElement = dateTime(it) }
        result.pathway?.let {
            addClass_().setType(concept(NabdSystems.COVERAGE_CLASS, "plan")).setValue(identifier(NabdSystems.PATHWAY, it.cnamCode))
        }
        result.fund?.let {
            addClass_().setType(concept(NabdSystems.COVERAGE_CLASS, "group")).setValue(identifier(NabdSystems.FUND, it))
        }
        result.familyDoctorCode?.let { addExtension(NabdExtensions.FAMILY_DOCTOR, identifier(NabdSystems.PROVIDER_CODE, it)) }
        result.cardColor?.let { addExtension(NabdExtensions.CARD_COLOR, CodeType(it)) }
    }

    fun fromFhir(resource: CoverageEligibilityResponse): CoverageResult {
        val insurance = resource.insurance.firstOrNull()
        val status = when {
            resource.outcome == EligibilityOutcome.ERROR || insurance == null -> CoverageStatus.UNKNOWN
            insurance.inforce -> CoverageStatus.COVERED
            else -> CoverageStatus.CLOSED
        }
        val coverage = insurance?.coverage?.let { resource.containedOf(it) } as? Coverage
        val item = insurance?.item?.firstOrNull { it.category.codeOf(NabdSystems.PRESTATION_TYPE) != null }
            ?: insurance?.item?.firstOrNull { it.category.codeOf(NabdSystems.APCI) == null }
        val benefits = item?.benefit.orEmpty()
        val ceilingBenefit = benefits.firstOrNull { it.type.anyCode() == "benefit" && it.hasAllowedMoney() }
        val copayBenefit = benefits.firstOrNull { it.type.anyCode() == "copay-percent" && it.hasAllowedUnsignedIntType() }
        val classes = coverage?.class_.orEmpty()
        return CoverageResult(
            patient = resource.patient.toPatientRef(),
            status = status,
            closureReason = insurance?.ext(NabdExtensions.CLOSURE_REASON).asCode()?.let { fromCnamCode<ClosureReason>(it) }
                ?: if (status == CoverageStatus.CLOSED) ClosureReason.OTHER else null,
            pathway = classes.firstOrNull { it.type.anyCode() == "plan" }?.value?.value?.let { fromCnamCode<CarePathway>(it) },
            familyDoctorCode = (coverage?.ext(NabdExtensions.FAMILY_DOCTOR) as? Identifier)?.value,
            cardValidUntil = coverage?.takeIf { it.period.hasEnd() }?.period?.endElement?.toLocalDate(),
            fiscalYear = insurance?.takeIf { it.benefitPeriod.hasStart() }?.benefitPeriod?.startElement?.toLocalDate()?.year,
            ceiling = ceilingBenefit?.let {
                AnnualCeiling(it.allowedMoney.toMillimes(), (it.used as? Money)?.toMillimes() ?: 0)
            },
            activeApci = insurance?.extension.orEmpty()
                .filter { it.url == NabdExtensions.ACTIVE_APCI }
                .mapNotNull { resource.containedOf(it.value as Reference) as? Condition }
                .map { it.toApciDecision() },
            prestationType = (item?.category?.codeOf(NabdSystems.PRESTATION_TYPE) ?: item?.category?.anyCode())
                ?.let { code -> PrestationType.entries.firstOrNull { it.cnamCode == code } },
            applicableRatePercent = copayBenefit?.let { 100 - it.allowedUnsignedIntType.value },
            outsideCeiling = item?.ext(NabdExtensions.OUTSIDE_CEILING).asBoolean(),
            checkedAt = resource.createdElement.toInstant(),
            cnamErrorCode = resource.error.firstOrNull()?.code?.anyCode()?.let { CnamErrorCode.of(it) },
            beneficiary = coverage?.beneficiaryDetails() ?: Beneficiary(),
            fund = classes.firstOrNull { it.type.anyCode() == "group" }?.value?.value,
            cardNumber = coverage?.identifier?.valueOf(NabdSystems.CARE_CARD),
            cardColor = coverage?.ext(NabdExtensions.CARD_COLOR).asCode(),
        )
    }
}
