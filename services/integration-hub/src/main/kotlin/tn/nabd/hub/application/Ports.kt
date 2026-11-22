package tn.nabd.hub.application

import tn.nabd.hub.domain.BusinessMessage
import tn.nabd.hub.domain.CarePathway

/**
 * Outbound port — the legacy CNAM system seen through the **Anti-Corruption Layer**: business messages in,
 * business messages out. Implementations translate to the CNAM vocabulary and protect the call.
 *
 * @throws tn.nabd.hub.domain.CnamBusinessFault business rejection of the CNAM
 * @throws tn.nabd.hub.domain.CnamUnavailableException CNAM unreachable or circuit breaker open
 * @throws tn.nabd.hub.domain.CnamTimeoutException no answer within the timeout
 * @throws tn.nabd.hub.domain.PatientNotFoundException patient unknown to the platform directory
 */
fun interface CnamGateway {
    fun exchange(request: BusinessMessage): BusinessMessage
}

/** What the platform knows about an insured patient (reference data, `contracts/seed/seed-data.yaml`). */
data class InsuredRecord(
    val patientId: String,
    val cnamIdentifier: String,
    val pathway: CarePathway,
    val fund: String? = null,
    val cardNumber: String? = null,
    val cardColor: String? = null,
    val attendingPractitionerId: String? = null,
)

/** Outbound port — correspondence between platform patient ids and CNAM unique identifiers. */
interface PatientDirectory {
    fun findByPatientId(patientId: String): InsuredRecord?
    fun findByCnamIdentifier(cnamIdentifier: String): InsuredRecord?
}

/** State of the CNAM dependency, for the readiness probe. */
interface CnamHealth {
    fun isReachable(): Boolean
    fun isCircuitOpen(): Boolean
    fun retryAfterSeconds(): Long
}
