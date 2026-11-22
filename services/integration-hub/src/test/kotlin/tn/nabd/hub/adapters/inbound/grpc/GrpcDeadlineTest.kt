package tn.nabd.hub.adapters.inbound.grpc

import io.grpc.Status
import org.assertj.core.api.Assertions.assertThat
import org.awaitility.Awaitility.await
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Test
import tn.nabd.hub.CnamStub
import tn.nabd.hub.GrpcHarness
import tn.nabd.hub.TestHub
import java.time.Duration
import java.util.concurrent.TimeUnit

/** The CNAM call never outlives the gRPC caller: it is capped by the inbound deadline, not only by its own timeout. */
class GrpcDeadlineTest {

    private val cnam = CnamStub()
    private val hub = TestHub(cnam, requestTimeout = Duration.ofSeconds(8))
    private val grpc = GrpcHarness(hub)

    @AfterEach
    fun tearDown() {
        grpc.close()
        hub.close()
        cnam.close()
    }

    @Test
    fun `the SOAP call is abandoned when the caller's deadline expires`() {
        cnam.fallback = cnam.slow(Duration.ofSeconds(6))

        val error = GrpcHarness.statusOf {
            grpc.stub().withDeadlineAfter(400, TimeUnit.MILLISECONDS).checkCoverage(GrpcHarness.checkRequest())
        }

        assertThat(error.status.code).isEqualTo(Status.Code.DEADLINE_EXCEEDED)
        // Server side: the CNAM call ended as a timeout long before its own 8 s timeout (and before the 6 s answer).
        await().atMost(Duration.ofSeconds(3)).untilAsserted {
            assertThat(hub.breaker.circuitBreaker.metrics.numberOfFailedCalls).isEqualTo(1)
        }
    }
}
