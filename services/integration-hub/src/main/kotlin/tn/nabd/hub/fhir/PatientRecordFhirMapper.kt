package tn.nabd.hub.fhir

import org.hl7.fhir.r5.model.AllergyIntolerance
import org.hl7.fhir.r5.model.AllergyIntolerance.AllergyIntoleranceCriticality
import org.hl7.fhir.r5.model.Bundle
import org.hl7.fhir.r5.model.Bundle.BundleType
import org.hl7.fhir.r5.model.CodeType
import org.hl7.fhir.r5.model.CodeableConcept
import org.hl7.fhir.r5.model.CodeableReference
import org.hl7.fhir.r5.model.Coding
import org.hl7.fhir.r5.model.Condition
import org.hl7.fhir.r5.model.Enumerations.AdministrativeGender
import org.hl7.fhir.r5.model.Enumerations.ObservationStatus
import org.hl7.fhir.r5.model.MedicationRequest
import org.hl7.fhir.r5.model.MedicationRequest.MedicationRequestIntent
import org.hl7.fhir.r5.model.MedicationRequest.MedicationrequestStatus
import org.hl7.fhir.r5.model.Observation
import org.hl7.fhir.r5.model.Parameters
import org.hl7.fhir.r5.model.Patient
import org.hl7.fhir.r5.model.Provenance
import org.hl7.fhir.r5.model.Reference
import org.hl7.fhir.r5.model.Resource
import org.hl7.fhir.r5.model.StringType
import tn.nabd.hub.domain.Allergy
import tn.nabd.hub.domain.AllergySeverity
import tn.nabd.hub.domain.MedicalHistoryEntry
import tn.nabd.hub.domain.MedicineCategory
import tn.nabd.hub.domain.PatientRecord
import tn.nabd.hub.domain.PatientRecordRequest
import tn.nabd.hub.domain.PatientRef
import tn.nabd.hub.domain.Sex
import tn.nabd.hub.domain.Treatment
import tn.nabd.hub.domain.UntranslatableMessageException
import tn.nabd.hub.domain.fromCnamCode
import tn.nabd.hub.fhir.HistoryFhirMapper.toCertification

/**
 * Canonical Data Model — `consulterDossierPatient` ↔ `Patient` and clinical resources
 * (contracts/fhir/mapping-cnam.md §6, mapping-portal.md §2).
 */
internal object PatientRecordFhirMapper {

    private const val BLOOD_GROUP_LOINC = "882-1"

    fun toFhir(request: PatientRecordRequest): Parameters = Parameters().apply {
        addParameter().setName(HistoryFhirMapper.PARAM_PATIENT).setValue(patientReference(request.patient))
    }

    fun fromFhir(resource: Parameters) = PatientRecordRequest(HistoryFhirMapper.patientParameter(resource))

    /** The plain `Patient` resource served by `GET /fhir/Patient/{patientId}`. */
    fun patientResource(record: PatientRecord): Patient = Patient().apply {
        record.patient.patientId?.let { id = it }
        record.patient.cnamIdentifier?.let {
            addIdentifier(identifier(NabdSystems.CNAM_IDENTIFIER, it).setUse(org.hl7.fhir.r5.model.Identifier.IdentifierUse.OFFICIAL))
        }
        addName().setFamily(record.familyName).addGiven(record.givenName)
        gender = if (record.sex == Sex.MALE) AdministrativeGender.MALE else AdministrativeGender.FEMALE
        birthDateElement = date(record.birthDate)
        meta.lastUpdatedElement = instant(record.updatedAt)
        record.attendingPractitionerId?.let { addGeneralPractitioner(Reference("Practitioner/$it")) }
    }

    fun toFhir(record: PatientRecord): Bundle = Bundle().apply {
        type = BundleType.COLLECTION
        val subject = record.patient
        add(this, patientResource(record).apply { if (!hasId()) id = "patient" })
        record.bloodGroup?.let { group ->
            add(
                this,
                Observation().apply {
                    id = "groupe-sanguin"
                    status = ObservationStatus.FINAL
                    code = concept(NabdSystems.LOINC, BLOOD_GROUP_LOINC, "ABO and Rh group [Type] in Blood")
                    this.subject = patientReference(subject)
                    value = StringType(group)
                },
            )
        }
        record.history.forEachIndexed { index, entry ->
            add(
                this,
                Condition().apply {
                    id = "antecedent-${index + 1}"
                    clinicalStatus = concept(NabdSystems.CONDITION_CLINICAL, if (entry.active) "active" else "resolved")
                    addCategory(concept(NabdSystems.CONDITION_KIND, ConditionKind.HISTORY))
                    code = concept(NabdSystems.ICD10, entry.icd10Code, entry.label).setText(entry.label)
                    this.subject = patientReference(subject)
                    entry.since?.let { onset = dateTime(it) }
                },
            )
        }
        record.allergies.forEachIndexed { index, allergy ->
            add(
                this,
                AllergyIntolerance().apply {
                    id = "allergie-${index + 1}"
                    code = CodeableConcept().setText(allergy.substance)
                    patient = patientReference(subject)
                    criticality = if (allergy.severity == AllergySeverity.SEVERE) AllergyIntoleranceCriticality.HIGH else AllergyIntoleranceCriticality.LOW
                    addExtension(NabdExtensions.ALLERGY_SEVERITY, CodeType(allergy.severity.cnamCode))
                    allergy.reaction?.let { addReaction().addManifestation(CodeableReference(CodeableConcept().setText(it))) }
                },
            )
        }
        record.treatments.forEachIndexed { index, treatment ->
            add(
                this,
                MedicationRequest().apply {
                    id = "traitement-${index + 1}"
                    status = MedicationrequestStatus.ACTIVE
                    intent = MedicationRequestIntent.ORDER
                    val medicine = CodeableConcept().addCoding(Coding(NabdSystems.PCT, treatment.pctCode, treatment.brandName))
                    treatment.atcCode?.let { medicine.addCoding(Coding(NabdSystems.ATC, it, null)) }
                    medication = CodeableReference(medicine.setText(treatment.dci))
                    this.subject = patientReference(subject)
                    authoredOnElement = dateTime(treatment.since)
                    addDosageInstruction().text = treatment.dosage
                    addExtension(NabdExtensions.MEDICINE_CATEGORY, CodeType(treatment.category.cnamCode))
                },
            )
        }
        record.apciDecisions.forEach { decision -> add(this, apciCondition(decision, subject).apply { id = decision.decisionNumber }) }
        add(this, HistoryFhirMapper.certificationProvenance(record.certification, subject))
    }

    private fun add(bundle: Bundle, resource: Resource) {
        bundle.addEntry().setFullUrl(HistoryFhirMapper.fullUrl(resource)).setResource(resource)
    }

    fun fromFhir(bundle: Bundle): PatientRecord {
        val resources = bundle.entry.mapNotNull { it.resource }
        val patient = resources.filterIsInstance<Patient>().firstOrNull()
            ?: throw UntranslatableMessageException("Dossier patient sans ressource Patient.")
        val provenance = resources.filterIsInstance<Provenance>().firstOrNull()
            ?: throw UntranslatableMessageException("Dossier patient sans Provenance de certification.")
        val conditions = resources.filterIsInstance<Condition>()
        val name = patient.nameFirstRep
        val platformId = patient.idElement.idPart?.takeIf { it != "patient" }
        return PatientRecord(
            patient = PatientRef(platformId, patient.identifier.valueOf(NabdSystems.CNAM_IDENTIFIER)),
            familyName = name.family ?: "",
            givenName = name.givenAsSingleString ?: "",
            birthDate = patient.birthDateElement.toLocalDate(),
            sex = if (patient.gender == AdministrativeGender.FEMALE) Sex.FEMALE else Sex.MALE,
            bloodGroup = resources.filterIsInstance<Observation>()
                .firstOrNull { it.code.codeOf(NabdSystems.LOINC) == BLOOD_GROUP_LOINC }
                ?.let { (it.value as? StringType)?.value ?: (it.value as? CodeableConcept)?.text },
            history = conditions.filter { it.isKind(ConditionKind.HISTORY) }.map { condition ->
                MedicalHistoryEntry(
                    icd10Code = condition.code.codeOf(NabdSystems.ICD10) ?: "",
                    label = condition.code.text ?: condition.code.codingFirstRep.display ?: "",
                    since = if (condition.hasOnsetDateTimeType()) condition.onsetDateTimeType.toLocalDate() else null,
                    active = condition.clinicalStatus.anyCode() != "resolved",
                )
            },
            allergies = resources.filterIsInstance<AllergyIntolerance>().map { allergy ->
                Allergy(
                    substance = allergy.code.text ?: allergy.code.codingFirstRep.display ?: "",
                    reaction = allergy.reaction.firstOrNull()?.manifestation?.firstOrNull()?.concept?.text,
                    severity = allergy.ext(NabdExtensions.ALLERGY_SEVERITY).asCode()?.let { fromCnamCode<AllergySeverity>(it) }
                        ?: if (allergy.criticality == AllergyIntoleranceCriticality.HIGH) AllergySeverity.SEVERE else AllergySeverity.MILD,
                )
            },
            treatments = resources.filterIsInstance<MedicationRequest>().map { request ->
                val medicine = request.medication.concept
                val pct = medicine.coding.firstOrNull { it.system == NabdSystems.PCT }
                Treatment(
                    pctCode = pct?.code ?: "",
                    brandName = pct?.display ?: "",
                    dci = medicine.text ?: "",
                    atcCode = medicine.codeOf(NabdSystems.ATC),
                    category = fromCnamCode<MedicineCategory>(
                        request.ext(NabdExtensions.MEDICINE_CATEGORY).asCode() ?: MedicineCategory.NOT_REIMBURSABLE.cnamCode,
                    ),
                    dosage = request.dosageInstruction.firstOrNull()?.text ?: "",
                    since = request.authoredOnElement.toLocalDate(),
                )
            },
            apciDecisions = conditions.filter { it.isKind(ConditionKind.APCI_DECISION) }.map { it.toApciDecision() },
            updatedAt = patient.meta.lastUpdated.toInstant(),
            certification = provenance.toCertification(),
            attendingPractitionerId = patient.generalPractitioner.firstOrNull()?.reference?.substringAfter("Practitioner/"),
        )
    }
}
