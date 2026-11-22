package tn.nabd.hub.fhir

import org.hl7.fhir.r5.model.Bundle
import org.hl7.fhir.r5.model.Bundle.BundleType
import org.hl7.fhir.r5.model.Bundle.SearchEntryMode
import org.hl7.fhir.r5.model.CodeType
import org.hl7.fhir.r5.model.Condition
import org.hl7.fhir.r5.model.Coverage
import org.hl7.fhir.r5.model.DateType
import org.hl7.fhir.r5.model.Enumerations.ClaimProcessingCodes
import org.hl7.fhir.r5.model.Enumerations.Use
import org.hl7.fhir.r5.model.ExplanationOfBenefit
import org.hl7.fhir.r5.model.ExplanationOfBenefit.ExplanationOfBenefitStatus
import org.hl7.fhir.r5.model.Identifier
import org.hl7.fhir.r5.model.Money
import org.hl7.fhir.r5.model.Parameters
import org.hl7.fhir.r5.model.Provenance
import org.hl7.fhir.r5.model.Quantity
import org.hl7.fhir.r5.model.Reference
import org.hl7.fhir.r5.model.Resource
import tn.nabd.hub.domain.AnnualCeiling
import tn.nabd.hub.domain.BillingStatus
import tn.nabd.hub.domain.CareSheetSummary
import tn.nabd.hub.domain.Certification
import tn.nabd.hub.domain.CertifiedHistory
import tn.nabd.hub.domain.CnamErrorCode
import tn.nabd.hub.domain.Diagnosis
import tn.nabd.hub.domain.HistoryAct
import tn.nabd.hub.domain.HistoryRequest
import tn.nabd.hub.domain.InvalidRequestException
import tn.nabd.hub.domain.PatientRef
import tn.nabd.hub.domain.UntranslatableMessageException
import java.math.BigDecimal

/**
 * Canonical Data Model — `consulterHistorique` ↔ search parameters / `Bundle` of `ExplanationOfBenefit`
 * (contracts/fhir/mapping-cnam.md §5). The bundle also carries, as `include` entries, the `Condition`s
 * (diagnoses, APCI decisions), the `Coverage` holding the annual ceiling and the certification `Provenance`.
 */
internal object HistoryFhirMapper {

    const val PARAM_PATIENT = "patient"
    private const val PARAM_FROM = "from"
    private const val PARAM_TO = "to"

    fun toFhir(request: HistoryRequest): Parameters = Parameters().apply {
        addParameter().setName(PARAM_PATIENT).setValue(patientReference(request.patient))
        addParameter().setName(PARAM_FROM).setValue(date(request.from))
        addParameter().setName(PARAM_TO).setValue(date(request.to))
    }

    fun fromFhir(resource: Parameters): HistoryRequest = HistoryRequest(
        patient = patientParameter(resource),
        from = (resource.getParameter(PARAM_FROM)?.value as? DateType)?.toLocalDate()
            ?: throw InvalidRequestException("Le paramètre from est obligatoire."),
        to = (resource.getParameter(PARAM_TO)?.value as? DateType)?.toLocalDate()
            ?: throw InvalidRequestException("Le paramètre to est obligatoire."),
    )

    fun patientParameter(resource: Parameters): PatientRef =
        (resource.getParameter(PARAM_PATIENT)?.value as? Reference)?.toPatientRef()
            ?: throw InvalidRequestException("Le paramètre patient est obligatoire.")

    fun toFhir(history: CertifiedHistory): Bundle = Bundle().apply {
        type = BundleType.SEARCHSET
        total = history.careSheets.size
        // A searchset states the search it answers (FHIR R5 invariant bdl-18).
        val patientCriterion = history.patient.patientId?.let { "patient=$it" }
            ?: "patient.identifier=${NabdSystems.CNAM_IDENTIFIER}|${history.patient.cnamIdentifier.orEmpty()}"
        addLink()
            .setRelation(Bundle.LinkRelationTypes.SELF)
            .setUrl("$FHIR_BASE_URL/ExplanationOfBenefit?$patientCriterion&from=${history.from}&to=${history.to}")
        history.careSheets.forEach { sheet -> addMatch(this, explanationOfBenefit(history, sheet)) }
        history.diagnoses.forEachIndexed { index, diagnosis ->
            addInclude(this, diagnosisCondition(diagnosis, history.patient).apply { id = "diagnostic-${index + 1}" })
        }
        history.apciDecisions.forEach { decision ->
            addInclude(this, apciCondition(decision, history.patient).apply { id = decision.decisionNumber })
        }
        addInclude(this, ceilingCoverage(history))
        addInclude(
            this,
            certificationProvenance(history.certification, history.patient).apply {
                occurred = org.hl7.fhir.r5.model.Period()
                    .setStartElement(dateTime(history.from)).setEndElement(dateTime(history.to))
            },
        )
    }

    private fun addMatch(bundle: Bundle, resource: Resource) = bundle.addEntry().apply {
        fullUrl = fullUrl(resource)
        this.resource = resource
        search.mode = SearchEntryMode.MATCH
    }

    private fun addInclude(bundle: Bundle, resource: Resource) = bundle.addEntry().apply {
        fullUrl = fullUrl(resource)
        this.resource = resource
        search.mode = SearchEntryMode.INCLUDE
    }

    fun fullUrl(resource: Resource): String = "$FHIR_BASE_URL/${resource.fhirType()}/${resource.idElement.idPart}"

    private fun explanationOfBenefit(history: CertifiedHistory, sheet: CareSheetSummary) = ExplanationOfBenefit().apply {
        id = sheet.careSheetNumber
        addIdentifier(identifier(NabdSystems.CARE_SHEET_NUMBER, sheet.careSheetNumber))
        status = ExplanationOfBenefitStatus.ACTIVE
        type = concept(NabdSystems.CLAIM_TYPE, "professional")
        use = Use.CLAIM
        patient = patientReference(history.patient)
        billablePeriod = dayPeriod(sheet.careDate)
        createdElement = dateTime(sheet.filedOn)
        insurer = Reference().setDisplay(INSURER_DISPLAY)
        provider = identifierReference(NabdSystems.PROVIDER_CODE, sheet.providerCode)
        outcome = when (sheet.billingStatus) {
            BillingStatus.ACCEPTED -> ClaimProcessingCodes.COMPLETE
            BillingStatus.REJECTED -> ClaimProcessingCodes.ERROR
            BillingStatus.TO_REGULARIZE -> ClaimProcessingCodes.QUEUED
        }
        sheet.rejectionReason?.let {
            disposition = "Feuille rejetée : ${it.name}"
            addExtension(NabdExtensions.REJECTION_REASON, CodeType(it.name))
        }
        addExtension(NabdExtensions.OUTSIDE_CEILING, flag(sheet.outsideCeiling))
        history.acts.filter { it.careSheetNumber == sheet.careSheetNumber }.forEachIndexed { index, act ->
            addItem().apply {
                sequence = index + 1
                serviced = date(act.actDate)
                category = concept(NabdSystems.PRESTATION_TYPE, act.prestationType.cnamCode)
                productOrService = ClaimFhirMapper.actConcept(act.keyLetter, act.actCode, act.label)
                quantity = Quantity().setValue(act.coefficient)
                addExtension(NabdExtensions.PROVIDER, identifier(NabdSystems.PROVIDER_CODE, act.providerCode))
                act.icd10Code?.let { icd10 ->
                    // `diagnosis` / `addDiagnosis` resolve to the enclosing ExplanationOfBenefit.
                    val diagnosisSequence = diagnosis.size + 1
                    addDiagnosis().setSequence(diagnosisSequence).setDiagnosis(concept(NabdSystems.ICD10, icd10))
                    addDiagnosisSequence(diagnosisSequence)
                }
            }
        }
        addTotal().setCategory(ClaimFhirMapper.adjudication("submitted")).setAmount(money(sheet.totalMillimes))
        addTotal().setCategory(ClaimFhirMapper.adjudication("benefit")).setAmount(money(sheet.cnamShareMillimes))
        addTotal().setCategory(ClaimFhirMapper.adjudication("copay")).setAmount(money(sheet.copaymentMillimes))
        benefitPeriod = yearPeriod(history.fiscalYear)
        history.ceiling?.let { ceiling ->
            addBenefitBalance().apply {
                // As in the OpenAPI contract: plain code, no system (the HL7 example value set has no such code).
                category = concept(null, "medical")
                addFinancial().apply {
                    type = concept(NabdSystems.BENEFIT_TYPE, "benefit")
                    allowed = money(ceiling.ceilingMillimes)
                    used = money(ceiling.consumedMillimes)
                }
            }
        }
    }

    private fun ceilingCoverage(history: CertifiedHistory): Coverage =
        minimalCoverage(history.patient, "plafond-${history.fiscalYear}").apply {
            period = yearPeriod(history.fiscalYear)
            history.ceiling?.let {
                addExtension(NabdExtensions.CEILING, money(it.ceilingMillimes))
                addExtension(NabdExtensions.CEILING_CONSUMED, money(it.consumedMillimes))
            }
        }

    fun diagnosisCondition(diagnosis: Diagnosis, patient: PatientRef): Condition = Condition().apply {
        clinicalStatus = concept(NabdSystems.CONDITION_CLINICAL, "active")
        addCategory(concept(NabdSystems.CONDITION_KIND, if (diagnosis.apci) ConditionKind.APCI else ConditionKind.DIAGNOSIS))
        code = concept(NabdSystems.ICD10, diagnosis.icd10Code, diagnosis.label).setText(diagnosis.label)
        subject = patientReference(patient)
        onset = dateTime(diagnosis.diagnosedOn)
    }

    fun certificationProvenance(certification: Certification, patient: PatientRef): Provenance = Provenance().apply {
        id = "certification"
        addTarget(patientReference(patient))
        recordedElement = instant(certification.certifiedAt)
        addAgent().who = Reference().setDisplay(certification.certifiedBy)
        addEntity()
            .setRole(Provenance.ProvenanceEntityRole.SOURCE)
            .setWhat(identifierReference(NabdSystems.CERTIFICATION_REFERENCE, certification.reference))
    }

    fun Provenance.toCertification(): Certification = Certification(
        certifiedBy = agent.firstOrNull()?.who?.display ?: "",
        certifiedAt = recorded.toInstant(),
        reference = entity.firstOrNull()?.what?.identifier?.value ?: "",
    )

    fun fromFhir(bundle: Bundle): CertifiedHistory {
        val resources = bundle.entry.mapNotNull { it.resource }
        val provenance = resources.filterIsInstance<Provenance>().firstOrNull()
            ?: throw UntranslatableMessageException("Historique sans Provenance de certification.")
        val coverage = resources.filterIsInstance<Coverage>().firstOrNull()
            ?: throw UntranslatableMessageException("Historique sans Coverage (exercice annuel).")
        val benefits = resources.filterIsInstance<ExplanationOfBenefit>()
        val conditions = resources.filterIsInstance<Condition>()
        if (!provenance.hasOccurredPeriod()) throw UntranslatableMessageException("Historique sans période (Provenance.occurredPeriod).")
        return CertifiedHistory(
            patient = coverage.beneficiary.toPatientRef(),
            from = provenance.occurredPeriod.startElement.toLocalDate(),
            to = provenance.occurredPeriod.endElement.toLocalDate(),
            acts = benefits.flatMap { historyActs(it) },
            diagnoses = conditions.filter { !it.isKind(ConditionKind.APCI_DECISION) }.map { condition ->
                Diagnosis(
                    icd10Code = condition.code.codeOf(NabdSystems.ICD10) ?: "",
                    label = condition.code.text ?: condition.code.codingFirstRep.display ?: "",
                    diagnosedOn = condition.onsetDateTimeType.toLocalDate(),
                    apci = condition.isKind(ConditionKind.APCI),
                )
            },
            careSheets = benefits.map { careSheetSummary(it) },
            apciDecisions = conditions.filter { it.isKind(ConditionKind.APCI_DECISION) }.map { it.toApciDecision() },
            fiscalYear = coverage.period.startElement.toLocalDate().year,
            ceiling = (coverage.ext(NabdExtensions.CEILING) as? Money)?.let {
                AnnualCeiling(it.toMillimes(), (coverage.ext(NabdExtensions.CEILING_CONSUMED) as? Money)?.toMillimes() ?: 0)
            },
            certification = provenance.toCertification(),
        )
    }

    private fun careSheetSummary(eob: ExplanationOfBenefit): CareSheetSummary {
        fun total(category: String): Long =
            eob.total.firstOrNull { it.category.anyCode() == category }?.amount?.toMillimes() ?: 0
        return CareSheetSummary(
            careSheetNumber = eob.identifier.valueOf(NabdSystems.CARE_SHEET_NUMBER)
                ?: throw UntranslatableMessageException("ExplanationOfBenefit sans numéro de bulletin de soins."),
            careDate = if (eob.billablePeriod.hasStart()) eob.billablePeriod.startElement.toLocalDate() else eob.createdElement.toLocalDate(),
            filedOn = eob.createdElement.toLocalDate(),
            providerCode = eob.provider.identifier.value ?: "",
            totalMillimes = total("submitted"),
            cnamShareMillimes = total("benefit"),
            copaymentMillimes = total("copay"),
            outsideCeiling = eob.ext(NabdExtensions.OUTSIDE_CEILING).asBoolean(),
            billingStatus = when (eob.outcome) {
                ClaimProcessingCodes.ERROR -> BillingStatus.REJECTED
                ClaimProcessingCodes.QUEUED -> BillingStatus.TO_REGULARIZE
                else -> BillingStatus.ACCEPTED
            },
            rejectionReason = eob.ext(NabdExtensions.REJECTION_REASON).asCode()?.let { CnamErrorCode.of(it) },
        )
    }

    private fun historyActs(eob: ExplanationOfBenefit): List<HistoryAct> {
        val number = eob.identifier.valueOf(NabdSystems.CARE_SHEET_NUMBER) ?: return emptyList()
        return eob.item.map { item ->
            val product = item.productOrService
            val act = product.coding.firstOrNull { it.system == NabdSystems.ACT }
            val diagnosisSequence = item.diagnosisSequence.firstOrNull()?.value
            HistoryAct(
                actDate = item.servicedDateType.toLocalDate(),
                actCode = act?.code ?: product.text ?: "",
                label = act?.display ?: "",
                prestationType = ClaimFhirMapper.prestationType(item.category)
                    ?: throw UntranslatableMessageException("Acte d'historique sans type de prestation."),
                keyLetter = ClaimFhirMapper.keyLetter(product.codeOf(NabdSystems.KEY_LETTER) ?: ""),
                coefficient = item.quantity.value ?: BigDecimal.ONE,
                providerCode = (item.ext(NabdExtensions.PROVIDER) as? Identifier)?.value ?: eob.provider.identifier.value ?: "",
                icd10Code = eob.diagnosis.firstOrNull { it.sequence == diagnosisSequence }
                    ?.diagnosisCodeableConcept?.codeOf(NabdSystems.ICD10),
                careSheetNumber = number,
            )
        }
    }
}
