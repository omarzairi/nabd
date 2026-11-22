package tn.nabd.hub.adapters.inbound.rest

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import java.io.ByteArrayInputStream
import java.net.URI
import java.net.http.HttpRequest
import java.net.http.HttpResponse

/** Request bodies are bounded (1 MiB): refused after authentication, before anything is buffered or parsed. */
class RequestBodyLimitHttpTest : HttpApiTestBase() {

    private val oversized = "x".repeat(1_500_000)

    @Test
    fun `an oversized translate body is a 413 problem`() {
        val response = send("POST", "/translate", medecin, translateRequest("application/json", "CHECK_COVERAGE_REQUEST", oversized), "application/json")

        assertThat(response.statusCode()).isEqualTo(413)
        assertThat(contentType(response)).startsWith("application/problem+json")
        assertThat(json(response)["code"].asString).isEqualTo("PAYLOAD_TOO_LARGE")
        assertThat(json(response)["type"].asString).isEqualTo("https://nabd.tn/problems/payload-too-large")
    }

    @Test
    fun `an oversized FHIR body is a 413 OperationOutcome`() {
        val response = send("POST", CHECK, medecin, """{"resourceType":"CoverageEligibilityRequest","text":"$oversized"}""")

        assertThat(response.statusCode()).isEqualTo(413)
        assertThat(contentType(response)).startsWith("application/fhir+json")
        assertThat(issue(response)["code"].asString).isEqualTo("invalid")
        assertThat(cnam.requests).isEmpty()
    }

    @Test
    fun `a chunked body without Content-Length is bounded while it is read`() {
        val bytes = translateRequest("application/json", "CHECK_COVERAGE_REQUEST", oversized).toByteArray()
        val request = HttpRequest.newBuilder(URI("http://localhost:$port/translate"))
            .header("Authorization", "Bearer $medecin")
            .header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofInputStream { ByteArrayInputStream(bytes) })
            .build()

        val response = http.send(request, HttpResponse.BodyHandlers.ofString())

        assertThat(response.statusCode()).isEqualTo(413)
        assertThat(json(response)["code"].asString).isEqualTo("PAYLOAD_TOO_LARGE")
    }

    @Test
    fun `authentication comes before the size check`() {
        val response = send("POST", "/translate", null, oversized, "application/json")

        assertThat(response.statusCode()).isEqualTo(401)
    }

    @Test
    fun `a body under the limit is still served`() {
        val payload = """{"patientId":"0190a000-0000-7000-8000-000000000002","careDate":"2026-11-17","providerCode":"CNV-ETB-0001","prestationType":"CONSULTATION"}"""

        val response = send("POST", "/translate", medecin, translateRequest("application/json", "CHECK_COVERAGE_REQUEST", payload), "application/json")

        assertThat(response.statusCode()).isEqualTo(200)
    }
}
