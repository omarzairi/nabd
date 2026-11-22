package tn.nabd.hub.fhir

import ca.uhn.fhir.context.FhirContext
import ca.uhn.fhir.parser.DataFormatException
import ca.uhn.fhir.parser.StrictErrorHandler
import org.hl7.fhir.r5.model.Bundle
import org.hl7.fhir.r5.model.Claim
import org.hl7.fhir.r5.model.ClaimResponse
import org.hl7.fhir.r5.model.CoverageEligibilityRequest
import org.hl7.fhir.r5.model.CoverageEligibilityResponse
import org.hl7.fhir.r5.model.Parameters
import org.hl7.fhir.r5.model.Patient
import org.hl7.fhir.r5.model.Resource
import tn.nabd.hub.domain.BusinessMessage
import tn.nabd.hub.domain.CareSheet
import tn.nabd.hub.domain.CareSheetRequest
import tn.nabd.hub.domain.CertifiedHistory
import tn.nabd.hub.domain.Comparison
import tn.nabd.hub.domain.ComparisonRequest
import tn.nabd.hub.domain.CoverageCheckRequest
import tn.nabd.hub.domain.CoverageResult
import tn.nabd.hub.domain.HistoryRequest
import tn.nabd.hub.domain.MessageType
import tn.nabd.hub.domain.PatientRecord
import tn.nabd.hub.domain.PatientRecordRequest
import tn.nabd.hub.domain.UntranslatableMessageException
import java.time.Clock

/** A business message in its canonical interchange form: the pivot exchanged between the Camel routes. */
data class CanonicalMessage(val type: MessageType, val resource: Resource)

/**
 * **Canonical Data Model** (EIP): every business message has exactly one canonical representation, an HL7 FHIR R5
 * resource. Each protocol needs only one translator pair to and from this pivot (2·N translators instead of N²).
 */
class CanonicalFhirCodec(private val clock: Clock = Clock.systemUTC()) {

    fun toCanonical(message: BusinessMessage): CanonicalMessage = when (message) {
        is CoverageCheckRequest -> CanonicalMessage(MessageType.CHECK_COVERAGE_REQUEST, EligibilityFhirMapper.toFhir(message, clock.instant()))
        is CoverageResult -> CanonicalMessage(MessageType.CHECK_COVERAGE_RESPONSE, EligibilityFhirMapper.toFhir(message))
        is CareSheetRequest -> CanonicalMessage(MessageType.ISSUE_CARE_SHEET_REQUEST, ClaimFhirMapper.toFhir(message))
        is CareSheet -> CanonicalMessage(MessageType.ISSUE_CARE_SHEET_RESPONSE, ClaimFhirMapper.toFhir(message))
        is HistoryRequest -> CanonicalMessage(MessageType.GET_CERTIFIED_HISTORY_REQUEST, HistoryFhirMapper.toFhir(message))
        is CertifiedHistory -> CanonicalMessage(MessageType.GET_CERTIFIED_HISTORY_RESPONSE, HistoryFhirMapper.toFhir(message))
        is ComparisonRequest -> CanonicalMessage(MessageType.COMPARE_PRESTATIONS_REQUEST, ComparisonFhirMapper.toFhir(message, clock.instant()))
        is Comparison -> CanonicalMessage(MessageType.COMPARE_PRESTATIONS_RESPONSE, ComparisonFhirMapper.toFhir(message, clock.instant()))
        is PatientRecordRequest -> CanonicalMessage(MessageType.GET_PATIENT_RECORD_REQUEST, PatientRecordFhirMapper.toFhir(message))
        is PatientRecord -> CanonicalMessage(MessageType.GET_PATIENT_RECORD_RESPONSE, PatientRecordFhirMapper.toFhir(message))
    }

    fun fromCanonical(message: CanonicalMessage): BusinessMessage = fromCanonical(message.type, message.resource)

    /**
     * Decodes a canonical resource. A resource that is valid FHIR but that the mappers cannot make sense of
     * (fractional box count, missing mandatory date, non-numeric APCI code…) is reported as untranslatable,
     * never as an unexpected error.
     */
    fun fromCanonical(type: MessageType, resource: Resource): BusinessMessage = try {
        decode(type, resource)
    } catch (e: tn.nabd.hub.domain.HubException) {
        throw e
    } catch (e: RuntimeException) {
        throw UntranslatableMessageException("Ressource FHIR ${resource.fhirType()} intraduisible pour $type (${e.javaClass.simpleName}).", e)
    }

    private fun decode(type: MessageType, resource: Resource): BusinessMessage = when (type) {
        MessageType.CHECK_COVERAGE_REQUEST -> EligibilityFhirMapper.fromFhir(expect<CoverageEligibilityRequest>(resource), clock.instant())
        MessageType.CHECK_COVERAGE_RESPONSE -> EligibilityFhirMapper.fromFhir(expect<CoverageEligibilityResponse>(resource))
        MessageType.ISSUE_CARE_SHEET_REQUEST -> ClaimFhirMapper.fromFhir(expect<Claim>(resource))
        MessageType.ISSUE_CARE_SHEET_RESPONSE -> ClaimFhirMapper.fromFhir(expect<ClaimResponse>(resource))
        MessageType.GET_CERTIFIED_HISTORY_REQUEST -> HistoryFhirMapper.fromFhir(expect<Parameters>(resource))
        MessageType.GET_CERTIFIED_HISTORY_RESPONSE -> HistoryFhirMapper.fromFhir(expect<Bundle>(resource))
        MessageType.COMPARE_PRESTATIONS_REQUEST -> ComparisonFhirMapper.requestFromFhir(expect<Bundle>(resource))
        MessageType.COMPARE_PRESTATIONS_RESPONSE -> ComparisonFhirMapper.responseFromFhir(expect<Bundle>(resource))
        MessageType.GET_PATIENT_RECORD_REQUEST -> PatientRecordFhirMapper.fromFhir(expect<Parameters>(resource))
        MessageType.GET_PATIENT_RECORD_RESPONSE -> PatientRecordFhirMapper.fromFhir(expect<Bundle>(resource))
    }

    /** The plain `Patient` resource of a certified record (`GET /fhir/Patient/{patientId}`). */
    fun patientResource(record: PatientRecord): Patient = PatientRecordFhirMapper.patientResource(record)

    private inline fun <reified T : Resource> expect(resource: Resource): T = resource as? T
        ?: throw UntranslatableMessageException(
            "Ressource FHIR ${T::class.simpleName} attendue, ${resource.fhirType()} reçue.",
        )
}

/** JSON serialisation of the canonical model (HAPI FHIR, strict parsing). Thread-safe. */
object FhirJson {
    val context: FhirContext by lazy {
        FhirContext.forR5().apply { setParserErrorHandler(StrictErrorHandler()) }
    }

    fun encode(resource: Resource, pretty: Boolean = false): String =
        context.newJsonParser().setPrettyPrint(pretty).encodeResourceToString(resource)

    fun parse(json: String): Resource = try {
        context.newJsonParser().parseResource(json) as Resource
    } catch (e: DataFormatException) {
        throw UntranslatableMessageException("Ressource FHIR R5 invalide : ${e.message}", e)
    }

    inline fun <reified T : Resource> parseAs(json: String): T = parse(json) as? T
        ?: throw UntranslatableMessageException("Ressource FHIR ${T::class.simpleName} attendue.")
}
