package tn.nabd.hub.application

import tn.nabd.hub.domain.BusinessMessage
import tn.nabd.hub.domain.CareSheet
import tn.nabd.hub.domain.CareSheetRequest
import tn.nabd.hub.domain.CertifiedHistory
import tn.nabd.hub.domain.Comparison
import tn.nabd.hub.domain.ComparisonRequest
import tn.nabd.hub.domain.CoverageCheckRequest
import tn.nabd.hub.domain.CoverageResult
import tn.nabd.hub.domain.CoverageStatus
import tn.nabd.hub.domain.HistoryRequest
import tn.nabd.hub.domain.PatientNotFoundException
import tn.nabd.hub.domain.PatientRecord
import tn.nabd.hub.domain.PatientRecordRequest
import tn.nabd.hub.domain.PatientRef
import tn.nabd.hub.domain.PaymentMode

/**
 * **Content Enricher** (EIP): a message arrives knowing the patient by one identifier only — the platform id on
 * the modern side, the CNAM unique identifier on the legacy side. The enricher completes it from the patient
 * directory, and adds the few facts the target protocol requires but the source does not carry (payment mode
 * deduced from the care pathway, care card, attending practitioner).
 */
class CnamIdentityEnricher(private val directory: PatientDirectory) {

    /** Looks the insured up by whichever identifier the message carries. */
    fun lookup(patient: PatientRef): InsuredRecord? =
        patient.patientId?.let(directory::findByPatientId)
            ?: patient.cnamIdentifier?.let(directory::findByCnamIdentifier)

    fun enrich(message: BusinessMessage): BusinessMessage = merge(message, lookup(message.patient))

    /** Aggregation step of the enricher: merges the directory record into the message. */
    fun merge(message: BusinessMessage, record: InsuredRecord?): BusinessMessage {
        if (record == null) {
            // A coverage answer for an unknown insured is legitimate (status UNKNOWN): nothing to add.
            if (message is CoverageResult && message.status == CoverageStatus.UNKNOWN) return message
            throw PatientNotFoundException(message.patient.patientId ?: message.patient.cnamIdentifier ?: "?")
        }
        val patient = PatientRef(record.patientId, record.cnamIdentifier)
        return when (message) {
            is CoverageCheckRequest -> message.copy(patient = patient)
            is CoverageResult -> message.copy(
                patient = patient,
                fund = message.fund ?: record.fund,
                cardNumber = message.cardNumber ?: record.cardNumber,
                cardColor = message.cardColor ?: record.cardColor,
            )
            is CareSheetRequest -> message.copy(
                patient = patient,
                paymentMode = message.paymentMode ?: PaymentMode.forPathway(record.pathway),
            )
            is CareSheet -> message.copy(patient = patient)
            is HistoryRequest -> message.copy(patient = patient)
            is CertifiedHistory -> message.copy(patient = patient)
            is ComparisonRequest -> message.copy(patient = patient)
            is Comparison -> message.copy(patient = patient)
            is PatientRecordRequest -> message.copy(patient = patient)
            is PatientRecord -> message.copy(
                patient = patient,
                attendingPractitionerId = message.attendingPractitionerId ?: record.attendingPractitionerId,
            )
        }
    }
}
