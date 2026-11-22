package tn.nabd.hub.application

import org.slf4j.LoggerFactory
import tn.nabd.hub.domain.AdjudicationLine
import tn.nabd.hub.domain.BillingStatus
import tn.nabd.hub.domain.CareSheet
import tn.nabd.hub.domain.CareSheetRequest
import tn.nabd.hub.domain.CertifiedHistory
import tn.nabd.hub.domain.ClosureReason
import tn.nabd.hub.domain.CnamBusinessFault
import tn.nabd.hub.domain.CnamErrorCode
import tn.nabd.hub.domain.Comparison
import tn.nabd.hub.domain.ComparisonRequest
import tn.nabd.hub.domain.CoverageCheckRequest
import tn.nabd.hub.domain.CoverageResult
import tn.nabd.hub.domain.CoverageStatus
import tn.nabd.hub.domain.HistoryRequest
import tn.nabd.hub.domain.LineKind
import tn.nabd.hub.domain.PatientNotFoundException
import tn.nabd.hub.domain.PatientRecord
import tn.nabd.hub.domain.PatientRecordRequest
import tn.nabd.hub.domain.PatientRef
import tn.nabd.hub.domain.PrestationType
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/**
 * Use cases of the mediation service: the five coverage operations, with the business rules that belong to the
 * hub (not to the CNAM): « une urgence n'est jamais refusée » (spec §7, ruling R11).
 */
class CoverageMediator(private val cnam: CnamGateway, private val clock: Clock = Clock.systemUTC()) {

    private val log = LoggerFactory.getLogger(javaClass)

    /**
     * Never fails for a business reason: closed rights and expired card → CLOSED, unknown insured → UNKNOWN.
     * Only technical failures (CNAM unreachable, timeout, circuit open) propagate, and they are retryable.
     */
    fun checkCoverage(request: CoverageCheckRequest): CoverageResult = try {
        cnam.exchange(request) as CoverageResult
    } catch (fault: CnamBusinessFault) {
        if (fault.code !in CoverageRules.EXPECTED_FAULTS) {
            log.warn("Vérification de couverture : faute CNAM inattendue {} — couverture UNKNOWN.", fault.code)
        }
        CoverageRules.fromFault(request.patient, request.prestationType, fault.code, fault.message, clock.instant())
    } catch (unknown: PatientNotFoundException) {
        CoverageRules.unknown(request.patient, request.prestationType, CnamErrorCode.ASSURE_INCONNU, clock.instant())
    }

    /**
     * Files the care sheet today. In an emergency a sheet is always produced: when the CNAM cannot issue one
     * (unknown insured, closed rights, expired card) the hub returns a sheet « à régulariser » without number.
     * A sheet the CNAM rejects is reported as the business fault of its rejection reason.
     */
    fun issueCareSheet(request: CareSheetRequest): CareSheet {
        val filed = request.copy(filingDate = LocalDate.ofInstant(clock.instant(), TUNIS))
        val sheet = try {
            cnam.exchange(filed) as CareSheet
        } catch (fault: CnamBusinessFault) {
            if (!request.emergency || fault.code !in CoverageRules.NEVER_REFUSED_IN_EMERGENCY) throw fault
            return toRegularize(request)
        } catch (unknown: PatientNotFoundException) {
            if (!request.emergency) throw unknown
            return toRegularize(request)
        }
        if (sheet.billingStatus == BillingStatus.REJECTED && sheet.rejectionReason != null) {
            throw CnamBusinessFault(sheet.rejectionReason, "Feuille de soins rejetée par la CNAM : ${sheet.rejectionReason.name}.")
        }
        return sheet
    }

    fun certifiedHistory(request: HistoryRequest): CertifiedHistory = cnam.exchange(request) as CertifiedHistory

    fun comparePrestations(request: ComparisonRequest): Comparison = cnam.exchange(request) as Comparison

    fun patientRecord(request: PatientRecordRequest): PatientRecord = cnam.exchange(request) as PatientRecord

    /** Care sheet « à régulariser » built by the hub: nothing is covered until the situation is regularised. */
    private fun toRegularize(request: CareSheetRequest): CareSheet {
        val total = request.acts.sumOf { it.feeMillimes }
        return CareSheet(
            careSheetNumber = null,
            patient = PatientRef(request.patient.patientId, null),
            issuedAt = clock.instant(),
            totalMillimes = total,
            cnamShareMillimes = 0,
            copaymentMillimes = total,
            billingStatus = BillingStatus.TO_REGULARIZE,
            // Medicines are not priced here: their reference tariff is only known to the CNAM.
            lines = request.acts.map { act ->
                AdjudicationLine(
                    kind = LineKind.ACT,
                    code = act.actCode,
                    prestationType = act.prestationType,
                    billedMillimes = act.feeMillimes,
                    reimbursementBaseMillimes = act.feeMillimes,
                    ratePercent = 0,
                    cnamShareMillimes = 0,
                    outOfPocketMillimes = act.feeMillimes,
                    outsideCeiling = false,
                )
            },
            senderReference = request.idempotencyKey,
        )
    }

    private companion object {
        val TUNIS: ZoneId = ZoneId.of("Africa/Tunis")
    }
}

/** Ruling R11: how a CNAM business fault on `verifierDroitsCNAM` becomes a coverage status. */
object CoverageRules {

    val EXPECTED_FAULTS = setOf(CnamErrorCode.DROITS_FERMES, CnamErrorCode.CARTE_EXPIREE, CnamErrorCode.ASSURE_INCONNU)

    val NEVER_REFUSED_IN_EMERGENCY = EXPECTED_FAULTS

    private val CLOSURE_REASON_IN_MESSAGE = Regex("motif\\s*:\\s*([A-Z_]+)")

    fun fromFault(
        patient: PatientRef,
        prestationType: PrestationType?,
        code: CnamErrorCode,
        message: String?,
        at: Instant,
    ): CoverageResult = when (code) {
        CnamErrorCode.DROITS_FERMES -> closed(patient, prestationType, closureReasonIn(message), code, at)
        CnamErrorCode.CARTE_EXPIREE -> closed(patient, prestationType, ClosureReason.CARD_EXPIRED, code, at)
        else -> unknown(patient, prestationType, code, at)
    }

    fun unknown(patient: PatientRef, prestationType: PrestationType?, code: CnamErrorCode, at: Instant) = CoverageResult(
        // The CNAM identifier is left empty: the CNAM does not know this insured.
        patient = PatientRef(patient.patientId, if (code == CnamErrorCode.ASSURE_INCONNU) null else patient.cnamIdentifier),
        status = CoverageStatus.UNKNOWN,
        prestationType = prestationType,
        checkedAt = at,
        cnamErrorCode = code,
    )

    private fun closed(patient: PatientRef, prestationType: PrestationType?, reason: ClosureReason, code: CnamErrorCode, at: Instant) =
        CoverageResult(
            patient = patient,
            status = CoverageStatus.CLOSED,
            closureReason = reason,
            prestationType = prestationType,
            checkedAt = at,
            cnamErrorCode = code,
        )

    /** The fault message of `cnam-soap` quotes the closure reason (« motif : COTISATIONS_INSUFFISANTES »). */
    private fun closureReasonIn(message: String?): ClosureReason =
        message?.let { CLOSURE_REASON_IN_MESSAGE.find(it)?.groupValues?.get(1) }
            ?.let { code -> ClosureReason.entries.firstOrNull { it.cnamCode == code && it != ClosureReason.CARD_EXPIRED } }
            ?: ClosureReason.OTHER
}
