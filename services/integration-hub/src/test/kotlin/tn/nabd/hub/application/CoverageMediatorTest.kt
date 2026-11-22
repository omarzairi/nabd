package tn.nabd.hub.application

import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import tn.nabd.hub.Fixtures
import tn.nabd.hub.domain.BillingStatus
import tn.nabd.hub.domain.BusinessMessage
import tn.nabd.hub.domain.CareSheet
import tn.nabd.hub.domain.CareSheetRequest
import tn.nabd.hub.domain.ClosureReason
import tn.nabd.hub.domain.CnamBusinessFault
import tn.nabd.hub.domain.CnamErrorCode
import tn.nabd.hub.domain.CnamTimeoutException
import tn.nabd.hub.domain.CnamUnavailableException
import tn.nabd.hub.domain.CoverageStatus
import tn.nabd.hub.domain.PatientNotFoundException
import tn.nabd.hub.domain.PatientRef
import java.time.LocalDate

/** Business rules owned by the hub: « une urgence n'est jamais refusée » (spec §7, ruling R11). */
class CoverageMediatorTest {

    private fun mediator(answer: (BusinessMessage) -> BusinessMessage) = CoverageMediator(CnamGateway(answer), Fixtures.CLOCK)

    private fun failing(error: RuntimeException) = mediator { throw error }

    @Test
    fun `open rights are returned as the CNAM states them`() {
        val result = mediator { Fixtures.coverageFatma }.checkCoverage(Fixtures.coverageRequest)

        assertThat(result.status).isEqualTo(CoverageStatus.COVERED)
        assertThat(result.applicableRatePercent).isEqualTo(70)
        assertThat(result.ceiling!!.remainingMillimes).isEqualTo(270_000)
    }

    @Test
    fun `fault DROITS_FERMES is a CLOSED coverage, never an error`() {
        val fault = CnamBusinessFault(
            CnamErrorCode.DROITS_FERMES,
            "Les droits de l'assuré 1987654306 sont fermés au 2026-11-17 (motif : COTISATIONS_INSUFFISANTES).",
        )

        val result = failing(fault).checkCoverage(Fixtures.coverageRequest.copy(patient = Fixtures.both(Fixtures.SALMA)))

        assertThat(result.status).isEqualTo(CoverageStatus.CLOSED)
        assertThat(result.closureReason).isEqualTo(ClosureReason.INSUFFICIENT_CONTRIBUTIONS)
        assertThat(result.cnamErrorCode).isEqualTo(CnamErrorCode.DROITS_FERMES)
        assertThat(result.patient.patientId).isEqualTo(Fixtures.SALMA)
        assertThat(result.checkedAt).isEqualTo(Fixtures.NOW)
    }

    @Test
    fun `fault DROITS_FERMES without a known reason falls back to OTHER`() {
        val result = failing(CnamBusinessFault(CnamErrorCode.DROITS_FERMES, "Droits fermés.")).checkCoverage(Fixtures.coverageRequest)

        assertThat(result.status).isEqualTo(CoverageStatus.CLOSED)
        assertThat(result.closureReason).isEqualTo(ClosureReason.OTHER)
    }

    @Test
    fun `fault CARTE_EXPIREE is a CLOSED coverage with reason CARD_EXPIRED`() {
        val result = failing(CnamBusinessFault(CnamErrorCode.CARTE_EXPIREE, "Carte expirée.")).checkCoverage(Fixtures.coverageRequest)

        assertThat(result.status).isEqualTo(CoverageStatus.CLOSED)
        assertThat(result.closureReason).isEqualTo(ClosureReason.CARD_EXPIRED)
    }

    @Test
    fun `fault ASSURE_INCONNU is an UNKNOWN coverage without CNAM identifier`() {
        val result = failing(CnamBusinessFault(CnamErrorCode.ASSURE_INCONNU, "Assuré inconnu.")).checkCoverage(Fixtures.coverageRequest)

        assertThat(result.status).isEqualTo(CoverageStatus.UNKNOWN)
        assertThat(result.patient).isEqualTo(PatientRef(Fixtures.FATMA, null))
        assertThat(result.cnamErrorCode).isEqualTo(CnamErrorCode.ASSURE_INCONNU)
    }

    @Test
    fun `a patient unknown to the platform is an UNKNOWN coverage`() {
        val request = Fixtures.coverageRequest.copy(patient = PatientRef(Fixtures.UNKNOWN_PATIENT))

        val result = failing(PatientNotFoundException(Fixtures.UNKNOWN_PATIENT)).checkCoverage(request)

        assertThat(result.status).isEqualTo(CoverageStatus.UNKNOWN)
        assertThat(result.patient.patientId).isEqualTo(Fixtures.UNKNOWN_PATIENT)
    }

    @Test
    fun `any other CNAM business fault leaves the coverage UNKNOWN`() {
        val result = failing(CnamBusinessFault(CnamErrorCode.PRESTATAIRE_NON_CONVENTIONNE, "Non conventionné."))
            .checkCoverage(Fixtures.coverageRequest)

        assertThat(result.status).isEqualTo(CoverageStatus.UNKNOWN)
        assertThat(result.cnamErrorCode).isEqualTo(CnamErrorCode.PRESTATAIRE_NON_CONVENTIONNE)
    }

    @Test
    fun `technical failures are not business outcomes and propagate to the caller`() {
        assertThatThrownBy { failing(CnamUnavailableException("injoignable")).checkCoverage(Fixtures.coverageRequest) }
            .isInstanceOf(CnamUnavailableException::class.java)
        assertThatThrownBy { failing(CnamTimeoutException("délai")).checkCoverage(Fixtures.coverageRequest) }
            .isInstanceOf(CnamTimeoutException::class.java)
    }

    @Test
    fun `the care sheet is filed today`() {
        var sent: CareSheetRequest? = null
        val request = Fixtures.careSheetRequest.copy(careDate = LocalDate.parse("2026-11-10"), filingDate = LocalDate.parse("2026-11-10"))

        mediator { sent = it as CareSheetRequest; Fixtures.careSheet }.issueCareSheet(request)

        assertThat(sent?.filingDate).isEqualTo(LocalDate.parse("2026-11-17"))
        assertThat(sent?.careDate).isEqualTo(LocalDate.parse("2026-11-10"))
    }

    @Test
    fun `an emergency care sheet for an unknown insured is issued TO_REGULARIZE without number`() {
        val sheet = failing(CnamBusinessFault(CnamErrorCode.ASSURE_INCONNU, "Assuré inconnu."))
            .issueCareSheet(Fixtures.careSheetRequest.copy(emergency = true))

        assertThat(sheet.billingStatus).isEqualTo(BillingStatus.TO_REGULARIZE)
        assertThat(sheet.careSheetNumber).isNull()
        assertThat(sheet.signedDocument).isNull()
        assertThat(sheet.totalMillimes).isEqualTo(75_000)
        assertThat(sheet.cnamShareMillimes).isZero()
        assertThat(sheet.copaymentMillimes).isEqualTo(75_000)
        assertThat(sheet.lines).hasSize(2)
        assertThat(sheet.issuedAt).isEqualTo(Fixtures.NOW)
    }

    @Test
    fun `an emergency care sheet is never refused for closed rights or an expired card`() {
        listOf(CnamErrorCode.DROITS_FERMES, CnamErrorCode.CARTE_EXPIREE).forEach { code ->
            val sheet = failing(CnamBusinessFault(code, "refus")).issueCareSheet(Fixtures.careSheetRequest.copy(emergency = true))
            assertThat(sheet.billingStatus).isEqualTo(BillingStatus.TO_REGULARIZE)
        }
        val unknownPatient = failing(PatientNotFoundException("x")).issueCareSheet(Fixtures.careSheetRequest.copy(emergency = true))
        assertThat(unknownPatient.billingStatus).isEqualTo(BillingStatus.TO_REGULARIZE)
    }

    @Test
    fun `outside emergencies the CNAM business fault is reported`() {
        assertThatThrownBy {
            failing(CnamBusinessFault(CnamErrorCode.DROITS_FERMES, "Droits fermés."))
                .issueCareSheet(Fixtures.careSheetRequest.copy(emergency = false))
        }.isInstanceOf(CnamBusinessFault::class.java)
    }

    @Test
    fun `other business faults are reported even in an emergency`() {
        assertThatThrownBy {
            failing(CnamBusinessFault(CnamErrorCode.PRESTATAIRE_NON_CONVENTIONNE, "Non conventionné."))
                .issueCareSheet(Fixtures.careSheetRequest.copy(emergency = true))
        }.isInstanceOf(CnamBusinessFault::class.java)
    }

    @Test
    fun `a sheet rejected by the CNAM is reported as the business fault of its rejection reason`() {
        val rejected: CareSheet = Fixtures.careSheet.copy(billingStatus = BillingStatus.REJECTED, rejectionReason = CnamErrorCode.DELAI_DEPOT_DEPASSE)

        assertThatThrownBy { mediator { rejected }.issueCareSheet(Fixtures.careSheetRequest) }
            .isInstanceOfSatisfying(CnamBusinessFault::class.java) { assertThat(it.code).isEqualTo(CnamErrorCode.DELAI_DEPOT_DEPASSE) }
    }
}
