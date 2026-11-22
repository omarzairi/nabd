package tn.nabd.hub.adapters.inbound.rest

import jakarta.servlet.http.HttpServletRequest
import org.hl7.fhir.r5.model.Bundle
import org.hl7.fhir.r5.model.Claim
import org.hl7.fhir.r5.model.CoverageEligibilityRequest
import org.hl7.fhir.r5.model.ExplanationOfBenefit
import org.hl7.fhir.r5.model.Resource
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController
import tn.nabd.hub.application.CoverageMediator
import tn.nabd.hub.application.InsuredRecord
import tn.nabd.hub.application.PatientDirectory
import tn.nabd.hub.domain.CareSheetRequest
import tn.nabd.hub.domain.CoverageCheckRequest
import tn.nabd.hub.domain.HistoryRequest
import tn.nabd.hub.domain.InvalidRequestException
import tn.nabd.hub.domain.MessageType
import tn.nabd.hub.domain.PatientNotFoundException
import tn.nabd.hub.domain.PatientRecordRequest
import tn.nabd.hub.domain.PatientRef
import tn.nabd.hub.domain.UntranslatableMessageException
import tn.nabd.hub.fhir.CanonicalFhirCodec
import tn.nabd.hub.fhir.FhirJson
import tn.nabd.hub.security.AccessDeniedException
import tn.nabd.hub.security.Roles
import java.time.Clock
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeParseException

/**
 * Inbound REST/FHIR adapter (contracts/openapi/integration-hub.v1.yaml): the FHIR R5 façade of the CNAM coverage.
 * Requests and responses are canonical resources; the use cases are the same as the gRPC API.
 */
@RestController
class FhirController(
    private val mediator: CoverageMediator,
    private val codec: CanonicalFhirCodec,
    private val directory: PatientDirectory,
    private val clock: Clock,
) {

    @GetMapping("/fhir/Patient/{patientId}", produces = [HttpErrors.FHIR_JSON_VALUE, "application/json"])
    fun readPatient(@PathVariable patientId: String, request: HttpServletRequest): ResponseEntity<String> {
        val principal = SecurityFilter.principal(request, Roles.PATIENT, Roles.MEDECIN, Roles.INFIRMIER, Roles.ADMIN, Roles.SERVICE)
        requireUuid(patientId, "patientId")
        if (!principal.mayAccessPatient(patientId)) throw AccessDeniedException("Un patient n'accède qu'à ses propres données.")
        val record = mediator.patientRecord(PatientRecordRequest(PatientRef(patientId)))
        return fhir(codec.patientResource(record))
    }

    @PostMapping("/fhir/CoverageEligibilityRequest/\$check", produces = [HttpErrors.FHIR_JSON_VALUE, "application/json"])
    fun checkEligibility(@RequestBody body: String, request: HttpServletRequest): ResponseEntity<String> {
        val principal = SecurityFilter.principal(request, Roles.PATIENT, Roles.MEDECIN, Roles.INFIRMIER, Roles.ADMIN, Roles.SERVICE)
        val check = fromFhir<CoverageEligibilityRequest>(MessageType.CHECK_COVERAGE_REQUEST, body) as CoverageCheckRequest
        // Own-data rule on the insured the request resolves to (same lookup as the enricher), checked before the 404 so
        // that a patient cannot probe which identifiers exist: an unresolved reference never matches a patient's claim.
        val known = findPatient(check.patient)
        val targetId = known?.patientId ?: check.patient.patientId
        if (!principal.mayAccessPatient(targetId.orEmpty())) throw AccessDeniedException("Un patient n'accède qu'à ses propres données.")
        // A patient id unknown to the platform is a 404; an insured unknown to the CNAM is a 200 (outcome = error).
        if (known == null) throw PatientNotFoundException(check.patient.patientId ?: check.patient.cnamIdentifier ?: "?")
        val coverage = try {
            mediator.checkCoverage(check)
        } catch (e: tn.nabd.hub.domain.CnamTimeoutException) {
            // Emergency path: for `$check` a timeout is, like any technical failure, a retryable 503 (mapping-cnam §3).
            throw tn.nabd.hub.domain.CnamUnavailableException(e.message ?: "La CNAM n'a pas répondu dans le délai imparti.", e)
        }
        return fhir(codec.toCanonical(coverage).resource)
    }

    @GetMapping("/fhir/ExplanationOfBenefit", produces = [HttpErrors.FHIR_JSON_VALUE, "application/json"])
    fun searchExplanationOfBenefit(
        @RequestParam(required = false) patient: String?,
        @RequestParam(required = false) from: String?,
        @RequestParam(required = false) to: String?,
        request: HttpServletRequest,
    ): ResponseEntity<String> {
        val principal = SecurityFilter.principal(request, Roles.PATIENT, Roles.MEDECIN, Roles.ADMIN, Roles.SERVICE)
        val patientId = patient ?: throw InvalidRequestException("Le paramètre patient est obligatoire.")
        requireUuid(patientId, "patient")
        if (!principal.mayAccessPatient(patientId)) throw AccessDeniedException("Un patient n'accède qu'à ses propres données.")
        // By default the period covers the current fiscal year.
        val today = LocalDate.ofInstant(clock.instant(), TUNIS)
        val history = mediator.certifiedHistory(
            HistoryRequest(
                patient = PatientRef(patientId),
                from = from?.let { date(it, "from") } ?: today.withDayOfYear(1),
                to = to?.let { date(it, "to") } ?: today,
            ),
        )
        // The REST contract returns the ExplanationOfBenefit entries only (the gRPC API carries the whole history).
        val bundle = codec.toCanonical(history).resource as Bundle
        bundle.entry.removeIf { it.resource !is ExplanationOfBenefit }
        bundle.total = bundle.entry.size
        return fhir(bundle)
    }

    @PostMapping("/fhir/Claim/\$submit", produces = [HttpErrors.FHIR_JSON_VALUE, "application/json"])
    fun submitClaim(@RequestBody body: String, request: HttpServletRequest): ResponseEntity<String> {
        SecurityFilter.principal(request, Roles.ADMIN, Roles.SERVICE)
        val claim = fromFhir<Claim>(MessageType.ISSUE_CARE_SHEET_REQUEST, body) as CareSheetRequest
        return fhir(codec.toCanonical(mediator.issueCareSheet(claim)).resource)
    }

    private fun fhir(resource: Resource): ResponseEntity<String> =
        ResponseEntity.ok().contentType(HttpErrors.FHIR_JSON).body(FhirJson.encode(resource))

    /** Parses the request resource; anything unreadable is a 400 `invalid` (not a 422). */
    private inline fun <reified T : Resource> fromFhir(type: MessageType, body: String) = try {
        codec.fromCanonical(type, FhirJson.parseAs<T>(body))
    } catch (e: UntranslatableMessageException) {
        throw InvalidRequestException(e.message ?: "Ressource FHIR invalide.", e)
    }

    private fun findPatient(patient: PatientRef): InsuredRecord? =
        patient.patientId?.let(directory::findByPatientId) ?: patient.cnamIdentifier?.let(directory::findByCnamIdentifier)

    private fun requireUuid(value: String, name: String) {
        if (!UUID_PATTERN.matches(value)) throw InvalidRequestException("Le paramètre $name doit être un UUID.")
    }

    private fun date(value: String, name: String): LocalDate = try {
        LocalDate.parse(value)
    } catch (e: DateTimeParseException) {
        throw InvalidRequestException("Le paramètre $name doit être une date AAAA-MM-JJ.", e)
    }

    private companion object {
        val TUNIS: ZoneId = ZoneId.of("Africa/Tunis")
        val UUID_PATTERN = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
    }
}
