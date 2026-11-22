package tn.nabd.hub.routes

import io.grpc.Status
import mockwebserver3.MockResponse
import org.assertj.core.api.Assertions.assertThat
import org.awaitility.Awaitility.await
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Test
import tn.nabd.hub.CnamStub
import tn.nabd.hub.Fixtures
import tn.nabd.hub.GrpcHarness
import tn.nabd.hub.GrpcHarness.Companion.checkRequest
import tn.nabd.hub.GrpcHarness.Companion.errorInfo
import tn.nabd.hub.GrpcHarness.Companion.statusOf
import tn.nabd.hub.TestHub
import tn.nabd.hub.adapters.outbound.soap.CnamResilienceSettings
import java.time.Duration

/**
 * Emergency path: on `CheckCoverage` every failure that is not a business outcome is a *retryable* technical
 * failure (`coverage.proto` allows only UNAVAILABLE / DEADLINE_EXCEEDED there) — including answers of the CNAM
 * the anti-corruption layer cannot understand.
 */
class CnamTechnicalFailureTest {

    private val cnam = CnamStub()
    private var hub = TestHub(cnam)
    private var grpc: GrpcHarness? = null

    private fun start(resilience: CnamResilienceSettings = CnamResilienceSettings(readAttempts = 1)): GrpcHarness {
        hub.close()
        hub = TestHub(cnam, resilience = resilience)
        return GrpcHarness(hub).also { grpc = it }
    }

    @AfterEach
    fun tearDown() {
        grpc?.close()
        hub.close()
        cnam.close()
    }

    private fun soapFault(code: String, reason: String): MockResponse = cnam.rawFault(
        """<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><soapenv:Fault>""" +
            """<faultcode>$code</faultcode><faultstring>$reason</faultstring></soapenv:Fault></soapenv:Body></soapenv:Envelope>""",
    )

    private val serverFault get() = soapFault("soapenv:Server", "Internal error")

    @Test
    fun `a SOAP Server fault on CheckCoverage is UNAVAILABLE, never INTERNAL, and the reply is dead-lettered`() {
        val grpc = start()
        cnam.enqueue(serverFault)

        val error = statusOf { grpc.stub().checkCoverage(checkRequest()) }

        assertThat(error.status.code).isEqualTo(Status.Code.UNAVAILABLE)
        assertThat(errorInfo(error).reason).isEqualTo("CNAM_PROTOCOL_ERROR")
        assertThat(errorInfo(error).domain).isEqualTo("cnam.nabd.tn")
        await().atMost(Duration.ofSeconds(5)).untilAsserted { assertThat(hub.deadLetters.total).isEqualTo(1) }
        assertThat(hub.deadLetters.latest().single().payload).contains("soapenv:Server")
    }

    @Test
    fun `a WS-Security rejection, a schema-invalid reply and a non-SOAP 404 are UNAVAILABLE on CheckCoverage`() {
        val grpc = start()
        val answers = listOf(
            soapFault("wsse:FailedAuthentication", "The security token could not be authenticated"),
            cnam.ok("<verifierDroitsCNAMResponse xmlns=\"http://nabd.tn/cnam/v1\"><surprise/></verifierDroitsCNAMResponse>"),
            MockResponse.Builder().code(404).body("<html>Not Found</html>").build(),
        )
        answers.forEach { answer ->
            cnam.enqueue(answer)

            val error = statusOf { grpc.stub().checkCoverage(checkRequest()) }

            assertThat(error.status.code).isEqualTo(Status.Code.UNAVAILABLE)
            assertThat(errorInfo(error).reason).isEqualTo("CNAM_PROTOCOL_ERROR")
        }
    }

    @Test
    fun `repeated SOAP Server faults open the circuit`() {
        val grpc = start(CnamResilienceSettings(readAttempts = 1, slidingWindowSize = 4, minimumNumberOfCalls = 2))
        cnam.fallback = serverFault

        repeat(2) { assertThat(statusOf { grpc.stub().checkCoverage(checkRequest()) }.status.code).isEqualTo(Status.Code.UNAVAILABLE) }

        assertThat(hub.breaker.isOpen).isTrue()
        val open = statusOf { grpc.stub().checkCoverage(checkRequest(Fixtures.SALMA)) }
        assertThat(open.status.code).isEqualTo(Status.Code.UNAVAILABLE)
        assertThat(errorInfo(open).reason).isEqualTo("CNAM_CIRCUIT_OPEN")
        assertThat(cnam.requests).hasSize(2)
    }

    @Test
    fun `a business fault carried by HTTP 500 is still not a failure for the circuit`() {
        val grpc = start(CnamResilienceSettings(readAttempts = 1, slidingWindowSize = 4, minimumNumberOfCalls = 2))
        cnam.fallback = cnam.rawFault(Fixtures.wsdlExample("fault-droits-fermes.soap11.xml"))

        repeat(4) { grpc.stub().checkCoverage(checkRequest(Fixtures.SALMA)) }

        assertThat(hub.breaker.isOpen).isFalse()
    }
}
