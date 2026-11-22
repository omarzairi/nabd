package tn.nabd.hub.adapters.inbound.rest

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import tn.nabd.hub.Fixtures
import java.time.Duration

/**
 * `$check` (emergency path): any technical failure of the CNAM — including a timeout and an answer the hub cannot
 * understand — is a retryable `503` with `Retry-After` (mapping-cnam.md §3, OpenAPI contract), never 500 / 504.
 */
class CheckEligibilityUnavailableHttpTest : HttpApiTestBase() {

    @Test
    fun `a CNAM timeout on check is a 503 with Retry-After`() {
        cnam.fallback = cnam.slow(Duration.ofSeconds(4))

        val response = send("POST", CHECK, medecin, eligibilityRequestFor(Fixtures.FATMA))

        assertThat(response.statusCode()).isEqualTo(503)
        assertThat(response.headers().firstValue("Retry-After")).hasValue("30")
        assertThat(contentType(response)).startsWith("application/fhir+json")
        assertThat(issue(response)["code"].asString).isEqualTo("transient")
    }

    @Test
    fun `a SOAP Server fault on check is a 503 with Retry-After`() {
        cnam.enqueue(
            cnam.rawFault(
                """<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><soapenv:Fault>""" +
                    """<faultcode>soapenv:Server</faultcode><faultstring>Internal error</faultstring></soapenv:Fault></soapenv:Body></soapenv:Envelope>""",
            ),
        )

        val response = send("POST", CHECK, medecin, eligibilityRequestFor(Fixtures.FATMA))

        assertThat(response.statusCode()).isEqualTo(503)
        assertThat(response.headers().firstValue("Retry-After")).hasValue("30")
        assertThat(issue(response)["code"].asString).isEqualTo("transient")
    }
}
