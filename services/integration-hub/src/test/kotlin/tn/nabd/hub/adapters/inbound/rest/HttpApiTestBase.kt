package tn.nabd.hub.adapters.inbound.rest

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.BeforeEach
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.context.TestConfiguration
import org.springframework.boot.test.web.server.LocalServerPort
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Import
import org.springframework.context.annotation.Primary
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import tn.nabd.hub.CnamStub
import tn.nabd.hub.Fixtures
import tn.nabd.hub.TestTokens
import tn.nabd.hub.security.TokenVerifier
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse

/** Tokens are validated against the test key instead of the Keycloak JWKS. */
@TestConfiguration
class TestSecurityConfiguration {
    @Bean
    @Primary
    fun testTokenVerifier(): TokenVerifier = TestTokens.verifier
}

/**
 * Harness of the HTTP tests: the assembled service (Spring Boot, Camel, HTTP and gRPC servers on random ports)
 * against a SOAP stub of the CNAM. Subclasses share one application context and one stub.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(TestSecurityConfiguration::class)
abstract class HttpApiTestBase {

    companion object {
        /** Shared by every HTTP test class (same cached application context); closed with the JVM. */
        val cnam = CnamStub()

        @JvmStatic
        @DynamicPropertySource
        fun properties(registry: DynamicPropertyRegistry) {
            registry.add("nabd.cnam.soap-url") { cnam.url }
            registry.add("nabd.cnam.ws-password") { "demo-password" }
            registry.add("nabd.cnam.read-attempts") { "1" }
            registry.add("nabd.cnam.request-timeout") { "1s" }
            registry.add("nabd.grpc-port") { "0" }
            registry.add("nabd.seed-data-path") { Fixtures.contractsDir.resolve("seed/seed-data.yaml").toString() }
            registry.add("nabd.fhir-validation-enabled") { "true" }
        }

        const val CHECK = "/fhir/CoverageEligibilityRequest/\$check"
        const val SUBMIT = "/fhir/Claim/\$submit"
    }

    @LocalServerPort
    protected var port: Int = 0

    protected val http: HttpClient = HttpClient.newHttpClient()

    @org.springframework.beans.factory.annotation.Autowired
    private lateinit var breaker: tn.nabd.hub.adapters.outbound.soap.CnamCircuitBreaker

    @BeforeEach
    fun resetStub() {
        cnam.reset()
        // The context is shared: a test that makes the CNAM fail must not leave the circuit open for the next one.
        breaker.circuitBreaker.reset()
    }

    protected fun send(
        method: String,
        path: String,
        token: String?,
        body: String? = null,
        contentType: String = "application/fhir+json",
        accept: String? = null,
    ): HttpResponse<String> {
        val builder = HttpRequest.newBuilder(URI("http://localhost:$port$path"))
        token?.let { builder.header("Authorization", "Bearer $it") }
        accept?.let { builder.header("Accept", it) }
        if (body != null) builder.header("Content-Type", contentType)
        builder.method(method, if (body == null) HttpRequest.BodyPublishers.noBody() else HttpRequest.BodyPublishers.ofString(body))
        return http.send(builder.build(), HttpResponse.BodyHandlers.ofString())
    }

    protected fun json(response: HttpResponse<String>): JsonObject = JsonParser.parseString(response.body()).asJsonObject

    protected fun contentType(response: HttpResponse<String>): String = response.headers().firstValue("Content-Type").orElse("")

    protected fun issue(response: HttpResponse<String>): JsonObject = json(response)["issue"].asJsonArray[0].asJsonObject

    protected val medecin get() = TestTokens.token("medecin")
    protected val service get() = TestTokens.service()

    protected fun eligibilityRequestFor(patientId: String) = """
        {"resourceType":"CoverageEligibilityRequest","status":"active","purpose":["validation","benefits"],
         "patient":{"reference":"Patient/$patientId"},"servicedDate":"2026-11-17","created":"2026-11-17T09:15:00Z",
         "provider":{"identifier":{"system":"https://nabd.tn/fhir/sid/cnam-code-conventionnel","value":"CNV-ETB-0001"}},
         "insurer":{"display":"CNAM (simulation Nabd)"},
         "item":[{"category":{"coding":[{"system":"https://nabd.tn/fhir/CodeSystem/cnam-type-prestation","code":"CONSULTATION"}]}}]}
    """.trimIndent()

    protected fun translateRequest(source: String, type: String, payload: String): String = JsonObject().apply {
        addProperty("sourceContentType", source)
        addProperty("messageType", type)
        addProperty("payload", payload)
    }.toString()
}
