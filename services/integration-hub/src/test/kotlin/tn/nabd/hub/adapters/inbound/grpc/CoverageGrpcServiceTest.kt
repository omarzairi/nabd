package tn.nabd.hub.adapters.inbound.grpc

import com.google.rpc.BadRequest
import com.google.rpc.ErrorInfo
import io.grpc.CallOptions
import io.grpc.Channel
import io.grpc.ClientCall
import io.grpc.ClientInterceptor
import io.grpc.ForwardingClientCall
import io.grpc.ManagedChannel
import io.grpc.Metadata
import io.grpc.MethodDescriptor
import io.grpc.Status
import io.grpc.StatusRuntimeException
import io.grpc.health.v1.HealthCheckRequest
import io.grpc.health.v1.HealthCheckResponse
import io.grpc.health.v1.HealthGrpc
import io.grpc.inprocess.InProcessChannelBuilder
import io.grpc.inprocess.InProcessServerBuilder
import io.grpc.protobuf.StatusProto
import nabd.coverage.v1.CoverageServiceGrpc
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.catchThrowableOfType
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Test
import tn.nabd.hub.CnamStub
import tn.nabd.hub.Fixtures
import tn.nabd.hub.TestHub
import tn.nabd.hub.TestTokens
import tn.nabd.hub.adapters.outbound.soap.CnamResilienceSettings
import tn.nabd.hub.domain.CnamErrorCode
import java.time.Duration
import java.util.concurrent.TimeUnit
import nabd.coverage.v1.CoverageOuterClass as Pb

/**
 * `nabd.coverage.v1.CoverageService` over an in-process gRPC server, with the real mediation stack behind it and
 * a SOAP stub as CNAM. Review focus of the task: business outcomes are never gRPC errors; a CNAM timeout opens the
 * circuit and yields UNAVAILABLE.
 */
class CoverageGrpcServiceTest {

    private val cnam = CnamStub()
    private var hub = TestHub(cnam)
    private var server: GrpcServerLifecycle? = null
    private var channel: ManagedChannel? = null

    private fun start(testHub: TestHub = hub) {
        hub = testHub
        val name = InProcessServerBuilder.generateName()
        server = GrpcServerLifecycle(0, CoverageGrpcService(testHub.mediator), AuthServerInterceptor(TestTokens.verifier)) {
            InProcessServerBuilder.forName(name).directExecutor()
        }.also { it.start() }
        channel = InProcessChannelBuilder.forName(name).directExecutor().build()
    }

    @AfterEach
    fun tearDown() {
        channel?.shutdownNow()?.awaitTermination(5, TimeUnit.SECONDS)
        server?.stop()
        hub.close()
        cnam.close()
    }

    private fun stub(token: String? = TestTokens.service()): CoverageServiceGrpc.CoverageServiceBlockingStub {
        val stub = CoverageServiceGrpc.newBlockingStub(channel)
        return if (token == null) stub else stub.withInterceptors(bearer(token))
    }

    private fun bearer(token: String) = object : ClientInterceptor {
        override fun <ReqT, RespT> interceptCall(
            method: MethodDescriptor<ReqT, RespT>,
            options: CallOptions,
            next: Channel,
        ): ClientCall<ReqT, RespT> = object : ForwardingClientCall.SimpleForwardingClientCall<ReqT, RespT>(next.newCall(method, options)) {
            override fun start(listener: Listener<RespT>, headers: Metadata) {
                headers.put(Metadata.Key.of("authorization", Metadata.ASCII_STRING_MARSHALLER), "Bearer $token")
                super.start(listener, headers)
            }
        }
    }

    private fun checkRequest(patientId: String = Fixtures.FATMA): Pb.CheckCoverageRequest = Pb.CheckCoverageRequest.newBuilder()
        .setPatientId(patientId)
        .setCareDate("2026-11-17")
        .setProviderCode("CNV-ETB-0001")
        .setPrestationType(Pb.PrestationType.PRESTATION_TYPE_CONSULTATION)
        .build()

    private fun statusOf(call: () -> Any): StatusRuntimeException = catchThrowableOfType(StatusRuntimeException::class.java) { call() }

    private fun errorInfo(e: StatusRuntimeException): ErrorInfo =
        StatusProto.fromThrowable(e)!!.detailsList.first { it.`is`(ErrorInfo::class.java) }.unpack(ErrorInfo::class.java)

    // --- CheckCoverage: business outcomes are never errors (ruling R11) ----------------------------------------------

    @Test
    fun `CheckCoverage returns COVERED with rate and remaining ceiling`() {
        start()
        cnam.enqueue(cnam.ok(Fixtures.wsdlExample("verifierDroitsCNAM-response.xml")))

        val coverage = stub().checkCoverage(checkRequest()).coverage

        assertThat(coverage.status).isEqualTo(Pb.CoverageStatus.COVERAGE_STATUS_COVERED)
        assertThat(coverage.patientId).isEqualTo(Fixtures.FATMA)
        assertThat(coverage.cnamIdentifier).isEqualTo("1987654302")
        assertThat(coverage.applicableRatePercent).isEqualTo(70)
        assertThat(coverage.ceiling.ceilingMillimes).isEqualTo(450_000)
        assertThat(coverage.ceiling.remainingMillimes).isEqualTo(270_000)
        assertThat(coverage.pathway).isEqualTo(Pb.CarePathway.CARE_PATHWAY_PRIVATE)
        assertThat(coverage.familyDoctorCode).isEqualTo("CNV-MED-0003")
        assertThat(coverage.activeApciList).hasSize(1)
    }

    @Test
    fun `closed rights are returned as status CLOSED, never as a gRPC error`() {
        start()
        cnam.enqueue(cnam.rawFault(Fixtures.wsdlExample("fault-droits-fermes.soap11.xml")))

        val coverage = stub().checkCoverage(checkRequest(Fixtures.SALMA)).coverage

        assertThat(coverage.status).isEqualTo(Pb.CoverageStatus.COVERAGE_STATUS_CLOSED)
        assertThat(coverage.closureReason).isEqualTo(Pb.ClosureReason.CLOSURE_REASON_INSUFFICIENT_CONTRIBUTIONS)
        assertThat(coverage.patientId).isEqualTo(Fixtures.SALMA)
    }

    @Test
    fun `closed rights stated by a normal SOAP response are CLOSED with the CNAM reason`() {
        start()
        val closed = Fixtures.coverageFatma.copy(
            status = tn.nabd.hub.domain.CoverageStatus.CLOSED,
            closureReason = tn.nabd.hub.domain.ClosureReason.AFFILIATION_SUSPENDED,
        )
        cnam.enqueue(cnam.okFor(closed))

        val coverage = stub().checkCoverage(checkRequest()).coverage

        assertThat(coverage.status).isEqualTo(Pb.CoverageStatus.COVERAGE_STATUS_CLOSED)
        assertThat(coverage.closureReason).isEqualTo(Pb.ClosureReason.CLOSURE_REASON_AFFILIATION_SUSPENDED)
    }

    @Test
    fun `an expired card is CLOSED with CLOSURE_REASON_CARD_EXPIRED`() {
        start()
        cnam.enqueue(cnam.fault(CnamErrorCode.CARTE_EXPIREE))

        val coverage = stub().checkCoverage(checkRequest()).coverage

        assertThat(coverage.status).isEqualTo(Pb.CoverageStatus.COVERAGE_STATUS_CLOSED)
        assertThat(coverage.closureReason).isEqualTo(Pb.ClosureReason.CLOSURE_REASON_CARD_EXPIRED)
    }

    @Test
    fun `an unknown insured is returned as status UNKNOWN, never as a gRPC error`() {
        start()
        cnam.enqueue(cnam.faultWithDetail(Fixtures.wsdlExample("fault-assure-inconnu.xml")))

        val coverage = stub().checkCoverage(checkRequest()).coverage

        assertThat(coverage.status).isEqualTo(Pb.CoverageStatus.COVERAGE_STATUS_UNKNOWN)
        assertThat(coverage.cnamIdentifier).isEmpty()
        assertThat(coverage.hasCeiling()).isFalse()
    }

    @Test
    fun `a patient unknown to the platform is UNKNOWN too`() {
        start()

        val coverage = stub().checkCoverage(checkRequest(Fixtures.UNKNOWN_PATIENT)).coverage

        assertThat(coverage.status).isEqualTo(Pb.CoverageStatus.COVERAGE_STATUS_UNKNOWN)
        assertThat(cnam.requests).isEmpty()
    }

    // --- Technical failures ------------------------------------------------------------------------------------------

    @Test
    fun `a CNAM timeout is DEADLINE_EXCEEDED, then the circuit opens and the hub answers UNAVAILABLE`() {
        start(
            TestHub(
                cnam,
                requestTimeout = Duration.ofMillis(200),
                resilience = CnamResilienceSettings(readAttempts = 1, slidingWindowSize = 4, minimumNumberOfCalls = 2),
            ),
        )
        cnam.fallback = cnam.slow(Duration.ofSeconds(2))

        repeat(2) {
            val timeout = statusOf { stub().checkCoverage(checkRequest()) }
            assertThat(timeout.status.code).isEqualTo(Status.Code.DEADLINE_EXCEEDED)
            assertThat(errorInfo(timeout).reason).isEqualTo("CNAM_TIMEOUT")
        }

        assertThat(hub.breaker.isOpen).isTrue()
        val open = statusOf { stub().checkCoverage(checkRequest(Fixtures.SALMA)) }
        assertThat(open.status.code).isEqualTo(Status.Code.UNAVAILABLE)
        assertThat(errorInfo(open).reason).isEqualTo("CNAM_CIRCUIT_OPEN")
        assertThat(errorInfo(open).domain).isEqualTo("cnam.nabd.tn")
        // Fail fast: the third call (Salma) never reached the CNAM.
        org.awaitility.Awaitility.await().during(Duration.ofMillis(300)).atMost(Duration.ofSeconds(5)).until {
            cnam.requests.none { it.body?.utf8().orEmpty().contains("1987654306") }
        }
        assertThat(cnam.requests.size).isLessThanOrEqualTo(2)
    }

    @Test
    fun `an unreachable CNAM is UNAVAILABLE`() {
        start()
        cnam.close()

        val error = statusOf { stub().checkCoverage(checkRequest()) }

        assertThat(error.status.code).isEqualTo(Status.Code.UNAVAILABLE)
        assertThat(errorInfo(error).reason).isEqualTo("CNAM_UNAVAILABLE")
    }

    // --- Other RPCs: error table of coverage.proto -------------------------------------------------------------------

    @Test
    fun `IssueCareSheet returns the certified sheet with the signed document`() {
        start()
        cnam.enqueue(cnam.ok(Fixtures.wsdlExample("emettreFeuilleDeSoins-response.xml")))

        val sheet = stub().issueCareSheet(CoverageProtoTranslator.toProto(Fixtures.careSheetRequest)).careSheet

        assertThat(sheet.careSheetNumber).isEqualTo("BS-2026-000101")
        assertThat(sheet.billingStatus).isEqualTo(Pb.BillingStatus.BILLING_STATUS_ACCEPTED)
        assertThat(sheet.totalMillimes).isEqualTo(75_000)
        assertThat(sheet.cnamShareMillimes + sheet.copaymentMillimes).isEqualTo(sheet.totalMillimes)
        assertThat(sheet.remainingAfterMillimes).isZero()
        assertThat(sheet.linesList).hasSize(2)
        assertThat(sheet.signedDocument.toStringUtf8()).contains("ds:Signature")
        assertThat(sheet.signatureVerified).isFalse()
    }

    @Test
    fun `IssueCareSheet outside an emergency reports DROITS_FERMES as FAILED_PRECONDITION with ErrorInfo`() {
        start()
        cnam.enqueue(cnam.rawFault(Fixtures.wsdlExample("fault-droits-fermes.soap11.xml")))
        val request = CoverageProtoTranslator.toProto(Fixtures.careSheetRequest.copy(emergency = false))

        val error = statusOf { stub().issueCareSheet(request) }

        assertThat(error.status.code).isEqualTo(Status.Code.FAILED_PRECONDITION)
        assertThat(errorInfo(error).reason).isEqualTo("DROITS_FERMES")
        assertThat(errorInfo(error).domain).isEqualTo("cnam.nabd.tn")
    }

    @Test
    fun `IssueCareSheet in an emergency for an unknown insured returns a sheet TO_REGULARIZE`() {
        start()
        cnam.enqueue(cnam.fault(CnamErrorCode.ASSURE_INCONNU))

        val sheet = stub().issueCareSheet(CoverageProtoTranslator.toProto(Fixtures.careSheetRequest)).careSheet

        assertThat(sheet.billingStatus).isEqualTo(Pb.BillingStatus.BILLING_STATUS_TO_REGULARIZE)
        assertThat(sheet.careSheetNumber).isEmpty()
        assertThat(sheet.signedDocument.isEmpty).isTrue()
    }

    @Test
    fun `the error table maps CNAM codes to gRPC codes`() {
        start()
        val expectations = mapOf(
            CnamErrorCode.ASSURE_INCONNU to Status.Code.NOT_FOUND,
            CnamErrorCode.PLAFOND_ATTEINT to Status.Code.FAILED_PRECONDITION,
            CnamErrorCode.PRESTATAIRE_NON_CONVENTIONNE to Status.Code.PERMISSION_DENIED,
        )
        expectations.forEach { (cnamCode, grpcCode) ->
            cnam.enqueue(cnam.fault(cnamCode))
            val error = statusOf { stub().getPatientRecord(Pb.GetPatientRecordRequest.newBuilder().setPatientId(Fixtures.AHMED).build()) }
            assertThat(error.status.code).`as`(cnamCode.name).isEqualTo(grpcCode)
            assertThat(errorInfo(error).reason).isEqualTo(cnamCode.name)
        }
    }

    @Test
    fun `GetPatientRecord, GetCertifiedHistory and ComparePrestations translate the CNAM answers`() {
        start()
        cnam.enqueue(cnam.okFor(Fixtures.record))
        cnam.enqueue(cnam.okFor(Fixtures.history))
        cnam.enqueue(cnam.okFor(Fixtures.comparison))

        val record = stub().getPatientRecord(Pb.GetPatientRecordRequest.newBuilder().setPatientId(Fixtures.AHMED).build()).record
        val history = stub().getCertifiedHistory(CoverageProtoTranslator.toProto(Fixtures.historyRequest))
        val comparison = stub().comparePrestations(CoverageProtoTranslator.toProto(Fixtures.comparisonRequest))

        assertThat(record).isEqualTo(CoverageProtoTranslator.toProto(Fixtures.record).record)
        assertThat(history).isEqualTo(CoverageProtoTranslator.toProto(Fixtures.history))
        assertThat(comparison).isEqualTo(CoverageProtoTranslator.toProto(Fixtures.comparison))
        assertThat(comparison.cnamShareDeltaMillimes).isEqualTo(6_900)
        assertThat(comparison.moreAdvantageous).isEqualTo(Pb.ComparisonOutcome.COMPARISON_OUTCOME_B)
    }

    // --- Validation and security -------------------------------------------------------------------------------------

    @Test
    fun `a protovalidate violation is INVALID_ARGUMENT with BadRequest details`() {
        start()
        val invalid = checkRequest().toBuilder().setPatientId("not-a-uuid").setCareDate("17/11/2026").build()

        val error = statusOf { stub().checkCoverage(invalid) }

        assertThat(error.status.code).isEqualTo(Status.Code.INVALID_ARGUMENT)
        val badRequest = StatusProto.fromThrowable(error)!!.detailsList.first { it.`is`(BadRequest::class.java) }.unpack(BadRequest::class.java)
        assertThat(badRequest.fieldViolationsList.map { it.field }).contains("patient_id", "care_date")
        assertThat(cnam.requests).isEmpty()
    }

    @Test
    fun `calls without a valid token are UNAUTHENTICATED`() {
        start()

        assertThat(statusOf { stub(token = null).checkCoverage(checkRequest()) }.status.code).isEqualTo(Status.Code.UNAUTHENTICATED)
        assertThat(statusOf { stub(TestTokens.token("service", signedWithForeignKey = true)).checkCoverage(checkRequest()) }.status.code)
            .isEqualTo(Status.Code.UNAUTHENTICATED)
        assertThat(statusOf { stub(TestTokens.token("service", audience = "another-api")).checkCoverage(checkRequest()) }.status.code)
            .isEqualTo(Status.Code.UNAUTHENTICATED)
    }

    @Test
    fun `callers without the service or admin role are PERMISSION_DENIED`() {
        start()

        val error = statusOf { stub(TestTokens.token("patient", patientId = Fixtures.FATMA)).checkCoverage(checkRequest()) }

        assertThat(error.status.code).isEqualTo(Status.Code.PERMISSION_DENIED)
        assertThat(cnam.requests).isEmpty()
    }

    @Test
    fun `the standard health service answers SERVING without authentication`() {
        start()

        val health = HealthGrpc.newBlockingStub(channel)
            .check(HealthCheckRequest.newBuilder().setService("nabd.coverage.v1.CoverageService").build())

        assertThat(health.status).isEqualTo(HealthCheckResponse.ServingStatus.SERVING)
    }
}
