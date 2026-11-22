package tn.nabd.hub

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.AfterAll
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import tn.nabd.hub.domain.BillingStatus
import tn.nabd.hub.domain.CarePathway
import tn.nabd.hub.domain.CareSheetRequest
import tn.nabd.hub.domain.ClosureReason
import tn.nabd.hub.domain.CoverageStatus
import tn.nabd.hub.domain.PatientRef
import tn.nabd.hub.domain.PatientRecordRequest
import java.time.Clock
import java.time.LocalDate
import java.time.ZoneId

/**
 * Container phase only (`gradlew test -Pintegration`): the anti-corruption layer against the **real** `cnam-soap`
 * service of the compose stack — real WS-Security validation (WSS4J), real XMLDSig signature, seeded insured.
 *
 * Requires `CNAM_SOAP_URL` (e.g. http://localhost:8081/ws/cnam) and `CNAM_WS_PASSWORD_HUB`.
 * Excluded from the default local run (no containers on the development machine).
 */
@Tag("integration")
class CnamSoapContainerPhaseTest {

    companion object {
        private val hub = TestHub(
            cnamUrl = System.getenv("CNAM_SOAP_URL") ?: "http://localhost:8081/ws/cnam",
            wsPassword = System.getenv("CNAM_WS_PASSWORD_HUB") ?: System.getenv("CNAM_WS_PASSWORD") ?: "",
            clock = Clock.systemUTC(),
        )

        @JvmStatic
        @AfterAll
        fun tearDown() = hub.close()
    }

    private val today: LocalDate = LocalDate.now(ZoneId.of("Africa/Tunis"))

    @Test
    fun `Fatma is covered on the private pathway with her annual ceiling`() {
        val coverage = hub.mediator.checkCoverage(Fixtures.coverageRequest.copy(patient = PatientRef(Fixtures.FATMA), careDate = today))

        assertThat(coverage.status).isEqualTo(CoverageStatus.COVERED)
        assertThat(coverage.pathway).isEqualTo(CarePathway.PRIVATE)
        assertThat(coverage.applicableRatePercent).isEqualTo(70)
        assertThat(coverage.ceiling!!.ceilingMillimes).isEqualTo(450_000)
    }

    @Test
    fun `Salma's rights are closed and her emergency care sheet is issued to regularize, signed by the CNAM`() {
        val coverage = hub.mediator.checkCoverage(Fixtures.coverageRequest.copy(patient = PatientRef(Fixtures.SALMA), careDate = today))
        assertThat(coverage.status).isEqualTo(CoverageStatus.CLOSED)
        assertThat(coverage.closureReason).isEqualTo(ClosureReason.INSUFFICIENT_CONTRIBUTIONS)

        val request: CareSheetRequest = Fixtures.careSheetRequest.copy(
            idempotencyKey = "it-${System.currentTimeMillis()}",
            patient = PatientRef(Fixtures.SALMA),
            careDate = today,
            medicines = emptyList(),
            apciDecisionNumber = null,
            paymentMode = null,
        )
        val sheet = hub.mediator.issueCareSheet(request)

        assertThat(sheet.billingStatus).isEqualTo(BillingStatus.TO_REGULARIZE)
        assertThat(sheet.signedDocument).contains("Signature")
        assertThat(sheet.signatureVerified).isTrue()
        // Idempotent on the sender reference: replaying returns the same sheet.
        assertThat(hub.mediator.issueCareSheet(request).careSheetNumber).isEqualTo(sheet.careSheetNumber)
    }

    @Test
    fun `Ahmed's certified patient record is translated`() {
        val record = hub.mediator.patientRecord(PatientRecordRequest(PatientRef(Fixtures.AHMED)))

        assertThat(record.familyName).isEqualTo("Ben Salah")
        assertThat(record.patient.cnamIdentifier).isEqualTo("1987654301")
        assertThat(record.certification.reference).isNotBlank()
    }
}
