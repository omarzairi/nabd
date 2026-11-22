package tn.nabd.hub.routes

import mockwebserver3.MockResponse
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Test
import tn.nabd.hub.CnamStub
import tn.nabd.hub.Fixtures
import tn.nabd.hub.TestHub
import tn.nabd.hub.adapters.outbound.soap.CnamResilienceSettings
import java.time.Duration

/** A retried call is a new SOAP message: the CNAM rejects a replayed UsernameToken nonce. */
class WsSecurityRetryTest {

    private val cnam = CnamStub()
    private val hub = TestHub(cnam, resilience = CnamResilienceSettings(readAttempts = 2, retryBackoff = Duration.ofMillis(10)))

    @AfterEach
    fun tearDown() {
        hub.close()
        cnam.close()
    }

    @Test
    fun `each retry attempt carries a fresh WS-Security nonce`() {
        cnam.enqueue(MockResponse.Builder().code(503).body("Service Unavailable").build())
        cnam.enqueue(cnam.ok(Fixtures.wsdlExample("verifierDroitsCNAM-response.xml")))

        hub.mediator.checkCoverage(Fixtures.coverageRequest)

        val nonce = Regex("<wsse:Nonce[^>]*>([^<]+)</wsse:Nonce>")
        val nonces = cnam.requests.map { nonce.find(it.body?.utf8().orEmpty())!!.groupValues[1] }
        assertThat(nonces).hasSize(2)
        assertThat(nonces[0]).isNotEqualTo(nonces[1])
    }
}
