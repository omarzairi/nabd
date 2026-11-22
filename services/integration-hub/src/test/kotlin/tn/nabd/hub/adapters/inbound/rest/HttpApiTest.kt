package tn.nabd.hub.adapters.inbound.rest

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import io.grpc.ManagedChannelBuilder
import io.grpc.health.v1.HealthCheckRequest
import io.grpc.health.v1.HealthCheckResponse
import io.grpc.health.v1.HealthGrpc
import mockwebserver3.MockResponse
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.AfterAll
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.context.TestConfiguration
import org.springframework.boot.test.web.server.LocalServerPort
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Primary
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import tn.nabd.hub.CnamStub
import tn.nabd.hub.Fixtures
import tn.nabd.hub.TestTokens
import tn.nabd.hub.adapters.inbound.grpc.GrpcServerLifecycle
import tn.nabd.hub.domain.CnamErrorCode
import tn.nabd.hub.security.TokenVerifier
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.util.concurrent.TimeUnit

/**
 * The assembled service (Spring Boot, Camel, HTTP and gRPC servers) against a SOAP stub of the CNAM:
 * REST/FHIR façade and translation lab exactly as described by contracts/openapi/integration-hub.v1.yaml.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class HttpApiTest {

    @TestConfiguration
    class TestSecurity {
        @Bean
        @Primary
        fun testTokenVerifier(): TokenVerifier = TestTokens.verifier
    }

    companion object {
        private val cnam = CnamStub()

        @JvmStatic
        @DynamicPropertySource
        fun properties(registry: DynamicPropertyRegistry) {
            registry.add("nabd.cnam.soap-url") { cnam.url }
            registry.add("nabd.cnam.ws-password") { "demo-password" }
            registry.add("nabd.cnam.read-attempts") { "1" }
            registry.add("nabd.grpc-port") { "0" }
            registry.add("nabd.seed-data-path") { Fixtures.contractsDir.resolve("seed/seed-data.yaml").toString() }
            registry.add("nabd.fhir-validation-enabled") { "true" }
        }

        @JvmStatic
        @AfterAll
        fun stopStub() = cnam.close()
    }

    @LocalServerPort
    private var port: Int = 0

    @Autowired
    private lateinit var grpcServer: GrpcServerLifecycle

    private val http = HttpClient.newHttpClient()

    @BeforeEach
    fun resetStub() {
        cnam.requests.clear()
        cnam.fallback = null
    }

    private fun send(method: String, path: String, token: String?, body: String? = null, contentType: String = "application/fhir+json"): HttpResponse<String> {
        val builder = HttpRequest.newBuilder(URI("http://localhost:$port$path"))
        token?.let { builder.header("Authorization", "Bearer $it") }
        if (body != null) builder.header("Content-Type", contentType)
        builder.method(method, if (body == null) HttpRequest.BodyPublishers.noBody() else HttpRequest.BodyPublishers.ofString(body))
        return http.send(builder.build(), HttpResponse.BodyHandlers.ofString())
    }

    private fun json(response: HttpResponse<String>): JsonObject = JsonParser.parseString(response.body()).asJsonObject

    private fun contentType(response: HttpResponse<String>) = response.headers().firstValue("Content-Type").orElse("")

    private fun issue(response: HttpResponse<String>): JsonObject = json(response)["issue"].asJsonArray[0].asJsonObject

    private val medecin get() = TestTokens.token("medecin")
    private val service get() = TestTokens.service()

    private val eligibilityRequest = """
        {"resourceType":"CoverageEligibilityRequest","status":"active","purpose":["validation","benefits"],
         "patient":{"reference":"Patient/%s"},"servicedDate":"2026-11-17","created":"2026-11-17T09:15:00Z",
         "provider":{"identifier":{"system":"https://nabd.tn/fhir/sid/cnam-code-conventionnel","value":"CNV-ETB-0001"}},
         "insurer":{"display":"CNAM (simulation Nabd)"},
         "item":[{"category":{"coding":[{"system":"https://nabd.tn/fhir/CodeSystem/cnam-type-prestation","code":"CONSULTATION"}]}}]}
    """.trimIndent()

    private val claim = """
        {"resourceType":"Claim","identifier":[{"system":"https://nabd.tn/fhir/sid/intervention-id","value":"0190a000-0000-7000-8005-000000000004"}],
         "status":"active","type":{"coding":[{"code":"professional"}]},"use":"claim",
         "patient":{"reference":"Patient/0190a000-0000-7000-8000-000000000004"},"created":"2026-11-17",
         "provider":{"identifier":{"system":"https://nabd.tn/fhir/sid/cnam-code-conventionnel","value":"CNV-ETB-0001"}},
         "priority":{"coding":[{"code":"stat"}]},
         "item":[{"sequence":1,"category":{"coding":[{"system":"https://nabd.tn/fhir/CodeSystem/cnam-type-prestation","code":"CONSULTATION"}]},
                  "productOrService":{"coding":[{"system":"https://nabd.tn/fhir/CodeSystem/cnam-lettre-cle","code":"Cs"}],"text":"CS-URG"},
                  "quantity":{"value":1},"net":{"value":45.000,"currency":"TND"}},
                 {"sequence":2,"category":{"coding":[{"system":"https://nabd.tn/fhir/CodeSystem/cnam-type-prestation","code":"ACTE_MEDICAL"}]},
                  "productOrService":{"coding":[{"system":"https://nabd.tn/fhir/CodeSystem/cnam-lettre-cle","code":"KE"}],"text":"ECG"},
                  "quantity":{"value":10},"net":{"value":30.000,"currency":"TND"}}]}
    """.trimIndent()

    // --- Health ------------------------------------------------------------------------------------------------------

    @Test
    fun `liveness and readiness probes are public`() {
        val live = send("GET", "/health/live", token = null)
        assertThat(live.statusCode()).isEqualTo(200)
        assertThat(json(live)["status"].asString).isEqualTo("UP")

        cnam.fallback = MockResponse.Builder().code(405).build()
        val ready = send("GET", "/health/ready", token = null)
        assertThat(ready.statusCode()).isEqualTo(200)
        assertThat(json(ready)["checks"].asJsonObject["cnam-soap"].asString).isEqualTo("UP")
    }

    @Test
    fun `the gRPC server listens next to the HTTP server and reports SERVING`() {
        val channel = ManagedChannelBuilder.forAddress("localhost", grpcServer.boundPort).usePlaintext().build()
        try {
            val health = HealthGrpc.newBlockingStub(channel).check(HealthCheckRequest.newBuilder().build())
            assertThat(health.status).isEqualTo(HealthCheckResponse.ServingStatus.SERVING)
        } finally {
            channel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS)
        }
    }

    // --- GET /fhir/Patient/{patientId} -------------------------------------------------------------------------------

    @Test
    fun `GET Patient returns the FHIR Patient built from the certified record`() {
        cnam.enqueue(cnam.okFor(Fixtures.record))

        val response = send("GET", "/fhir/Patient/${Fixtures.AHMED}", medecin)

        assertThat(response.statusCode()).isEqualTo(200)
        assertThat(contentType(response)).startsWith("application/fhir+json")
        val patient = json(response)
        assertThat(patient["resourceType"].asString).isEqualTo("Patient")
        assertThat(patient["id"].asString).isEqualTo(Fixtures.AHMED)
        val identifier = patient["identifier"].asJsonArray[0].asJsonObject
        assertThat(identifier["use"].asString).isEqualTo("official")
        assertThat(identifier["system"].asString).isEqualTo("https://nabd.tn/fhir/sid/cnam-identifiant-unique")
        assertThat(identifier["value"].asString).isEqualTo("1987654301")
        assertThat(patient["name"].asJsonArray[0].asJsonObject["family"].asString).isEqualTo("Ben Salah")
        assertThat(patient["gender"].asString).isEqualTo("male")
        assertThat(patient["birthDate"].asString).isEqualTo("1959-03-14")
        assertThat(patient["generalPractitioner"].asJsonArray[0].asJsonObject["reference"].asString)
            .isEqualTo("Practitioner/0190a000-0000-7000-8001-000000000001")
        assertThat(cnam.lastBody()).contains("consulterDossierPatient").contains("1987654301")
    }

    @Test
    fun `a patient reads his own record only`() {
        cnam.enqueue(cnam.okFor(Fixtures.record))
        val own = send("GET", "/fhir/Patient/${Fixtures.AHMED}", TestTokens.token("patient", patientId = Fixtures.AHMED))
        val other = send("GET", "/fhir/Patient/${Fixtures.AHMED}", TestTokens.token("patient", patientId = Fixtures.FATMA))

        assertThat(own.statusCode()).isEqualTo(200)
        assertThat(other.statusCode()).isEqualTo(403)
        assertThat(issue(other)["code"].asString).isEqualTo("forbidden")
        assertThat(cnam.requests).hasSize(1)
    }

    @Test
    fun `FHIR errors are OperationOutcome resources`() {
        val anonymous = send("GET", "/fhir/Patient/${Fixtures.AHMED}", token = null)
        assertThat(anonymous.statusCode()).isEqualTo(401)
        assertThat(contentType(anonymous)).startsWith("application/fhir+json")
        assertThat(json(anonymous)["resourceType"].asString).isEqualTo("OperationOutcome")
        assertThat(issue(anonymous)["code"].asString).isEqualTo("login")
        assertThat(issue(anonymous)["severity"].asString).isEqualTo("error")

        val unknown = send("GET", "/fhir/Patient/${Fixtures.UNKNOWN_PATIENT}", medecin)
        assertThat(unknown.statusCode()).isEqualTo(404)
        assertThat(issue(unknown)["code"].asString).isEqualTo("not-found")

        val malformed = send("GET", "/fhir/Patient/not-a-uuid", medecin)
        assertThat(malformed.statusCode()).isEqualTo(400)
        assertThat(issue(malformed)["code"].asString).isEqualTo("invalid")

        cnam.enqueue(cnam.fault(CnamErrorCode.ASSURE_INCONNU, "Aucun assuré social ne correspond à ce patient."))
        val unknownToCnam = send("GET", "/fhir/Patient/${Fixtures.AHMED}", medecin)
        assertThat(unknownToCnam.statusCode()).isEqualTo(404)
        val coding = issue(unknownToCnam)["details"].asJsonObject["coding"].asJsonArray[0].asJsonObject
        assertThat(coding["system"].asString).isEqualTo("https://nabd.tn/fhir/CodeSystem/cnam-code-erreur")
        assertThat(coding["code"].asString).isEqualTo("ASSURE_INCONNU")
        assertThat(issue(unknownToCnam)["diagnostics"].asString).isEqualTo("Aucun assuré social ne correspond à ce patient.")
    }

    // --- POST /fhir/CoverageEligibilityRequest/$check ----------------------------------------------------------------

    @Test
    fun `check answers 200 with the coverage in force, ceiling in decimal TND and copay percent`() {
        cnam.enqueue(cnam.ok(Fixtures.wsdlExample("verifierDroitsCNAM-response.xml")))

        val response = send("POST", "/fhir/CoverageEligibilityRequest/\$check", medecin, eligibilityRequest.format(Fixtures.FATMA))

        assertThat(response.statusCode()).isEqualTo(200)
        assertThat(contentType(response)).startsWith("application/fhir+json")
        val body = json(response)
        assertThat(body["resourceType"].asString).isEqualTo("CoverageEligibilityResponse")
        assertThat(body["outcome"].asString).isEqualTo("complete")
        assertThat(body["created"].asString).isEqualTo("2026-11-17T09:15:02Z")
        assertThat(body["patient"].asJsonObject["identifier"].asJsonObject["value"].asString).isEqualTo("1987654302")
        val insurance = body["insurance"].asJsonArray[0].asJsonObject
        assertThat(insurance["inforce"].asBoolean).isTrue()
        assertThat(insurance["benefitPeriod"].asJsonObject["start"].asString).isEqualTo("2026-01-01")
        val benefits = insurance["item"].asJsonArray[0].asJsonObject["benefit"].asJsonArray
        assertThat(benefits[0].asJsonObject["allowedMoney"].toString()).isEqualTo("""{"value":450.000,"currency":"TND"}""")
        assertThat(benefits[0].asJsonObject["usedMoney"].toString()).isEqualTo("""{"value":180.000,"currency":"TND"}""")
        assertThat(benefits[1].asJsonObject["allowedUnsignedInt"].asInt).isEqualTo(30)
    }

    @Test
    fun `check answers 200 with inforce false when rights are closed and outcome error when the insured is unknown`() {
        cnam.enqueue(cnam.rawFault(Fixtures.wsdlExample("fault-droits-fermes.soap11.xml")))
        val closed = send("POST", "/fhir/CoverageEligibilityRequest/\$check", medecin, eligibilityRequest.format(Fixtures.SALMA))

        assertThat(closed.statusCode()).isEqualTo(200)
        assertThat(json(closed)["outcome"].asString).isEqualTo("complete")
        assertThat(json(closed)["disposition"].asString).isEqualTo("Droits fermés : COTISATIONS_INSUFFISANTES")
        assertThat(json(closed)["insurance"].asJsonArray[0].asJsonObject["inforce"].asBoolean).isFalse()

        cnam.enqueue(cnam.faultWithDetail(Fixtures.wsdlExample("fault-assure-inconnu.xml")))
        val unknown = send("POST", "/fhir/CoverageEligibilityRequest/\$check", medecin, eligibilityRequest.format(Fixtures.FATMA))

        assertThat(unknown.statusCode()).isEqualTo(200)
        assertThat(json(unknown)["outcome"].asString).isEqualTo("error")
        assertThat(json(unknown)["error"].asJsonArray[0].asJsonObject["code"].asJsonObject["coding"].asJsonArray[0].asJsonObject["code"].asString)
            .isEqualTo("ASSURE_INCONNU")
    }

    @Test
    fun `check rejects unknown platform patients, invalid resources and unauthorised roles`() {
        val unknownPatient = send("POST", "/fhir/CoverageEligibilityRequest/\$check", medecin, eligibilityRequest.format(Fixtures.UNKNOWN_PATIENT))
        assertThat(unknownPatient.statusCode()).isEqualTo(404)

        val invalid = send("POST", "/fhir/CoverageEligibilityRequest/\$check", medecin, """{"resourceType":"CoverageEligibilityRequest","status":"active"}""")
        assertThat(invalid.statusCode()).isEqualTo(400)
        assertThat(issue(invalid)["code"].asString).isEqualTo("invalid")
        assertThat(issue(invalid)["diagnostics"].asString).isEqualTo("L'élément patient.reference est obligatoire.")

        val notJson = send("POST", "/fhir/CoverageEligibilityRequest/\$check", medecin, "<xml/>")
        assertThat(notJson.statusCode()).isEqualTo(400)

        val patient = send("POST", "/fhir/CoverageEligibilityRequest/\$check", TestTokens.token("patient", patientId = Fixtures.FATMA), eligibilityRequest.format(Fixtures.FATMA))
        assertThat(patient.statusCode()).isEqualTo(403)
        assertThat(cnam.requests).isEmpty()
    }

    @Test
    fun `a technical failure of the CNAM is a 503 with Retry-After`() {
        cnam.fallback = MockResponse.Builder().code(503).body("Service Unavailable").build()

        val response = send("POST", "/fhir/CoverageEligibilityRequest/\$check", medecin, eligibilityRequest.format(Fixtures.FATMA))

        assertThat(response.statusCode()).isEqualTo(503)
        assertThat(response.headers().firstValue("Retry-After")).hasValue("30")
        assertThat(issue(response)["code"].asString).isEqualTo("transient")
    }

    // --- GET /fhir/ExplanationOfBenefit ------------------------------------------------------------------------------

    @Test
    fun `the history search returns a searchset of ExplanationOfBenefit with the ceiling balance`() {
        cnam.enqueue(cnam.okFor(Fixtures.history))

        val response = send("GET", "/fhir/ExplanationOfBenefit?patient=${Fixtures.MOHAMED}&from=2026-01-01&to=2026-11-17", medecin)

        assertThat(response.statusCode()).isEqualTo(200)
        val bundle = json(response)
        assertThat(bundle["resourceType"].asString).isEqualTo("Bundle")
        assertThat(bundle["type"].asString).isEqualTo("searchset")
        assertThat(bundle["total"].asInt).isEqualTo(2)
        val resources = bundle["entry"].asJsonArray.map { it.asJsonObject["resource"].asJsonObject }
        assertThat(resources.map { it["resourceType"].asString }).containsOnly("ExplanationOfBenefit")
        val first = resources[0]
        assertThat(first["identifier"].asJsonArray[0].asJsonObject["value"].asString).isEqualTo("BS-2026-000005")
        assertThat(first["created"].asString).isEqualTo("2026-03-20")
        assertThat(first["total"].asJsonArray[0].asJsonObject["amount"].toString()).isEqualTo("""{"value":30.000,"currency":"TND"}""")
        val balance = first["benefitBalance"].asJsonArray[0].asJsonObject["financial"].asJsonArray[0].asJsonObject
        assertThat(balance["allowedMoney"].toString()).isEqualTo("""{"value":900.000,"currency":"TND"}""")
        assertThat(balance["usedMoney"].toString()).isEqualTo("""{"value":412.500,"currency":"TND"}""")
        assertThat(cnam.lastBody()).contains("<dateDebut>2026-01-01</dateDebut>").contains("<dateFin>2026-11-17</dateFin>")
    }

    @Test
    fun `the history search requires the patient parameter and the right to read that patient`() {
        assertThat(send("GET", "/fhir/ExplanationOfBenefit", medecin).statusCode()).isEqualTo(400)
        assertThat(send("GET", "/fhir/ExplanationOfBenefit?patient=${Fixtures.MOHAMED}&from=hier", medecin).statusCode()).isEqualTo(400)
        assertThat(send("GET", "/fhir/ExplanationOfBenefit?patient=${Fixtures.MOHAMED}", TestTokens.token("infirmier")).statusCode()).isEqualTo(403)
        assertThat(send("GET", "/fhir/ExplanationOfBenefit?patient=${Fixtures.MOHAMED}", TestTokens.token("patient", patientId = Fixtures.AHMED)).statusCode())
            .isEqualTo(403)
    }

    // --- POST /fhir/Claim/$submit ------------------------------------------------------------------------------------

    @Test
    fun `submit translates the Claim of the contract example and returns the ClaimResponse`() {
        cnam.enqueue(cnam.ok(Fixtures.wsdlExample("emettreFeuilleDeSoins-response.xml")))

        val response = send("POST", "/fhir/Claim/\$submit", service, claim)

        assertThat(response.statusCode()).isEqualTo(200)
        val body = json(response)
        assertThat(body["resourceType"].asString).isEqualTo("ClaimResponse")
        assertThat(body["identifier"].asJsonArray[0].asJsonObject["value"].asString).isEqualTo("BS-2026-000101")
        assertThat(body["outcome"].asString).isEqualTo("complete")
        assertThat(body["created"].asString).isEqualTo("2026-11-17T10:42:31Z")
        assertThat(body["payment"].asJsonObject["amount"].toString()).isEqualTo("""{"value":45.000,"currency":"TND"}""")
        assertThat(body["item"].asJsonArray).hasSize(2)
        val sent = cnam.lastBody()
        assertThat(sent).contains("<referenceEmetteur>0190a000-0000-7000-8005-000000000004</referenceEmetteur>")
            .contains("<identifiantUnique>1987654304</identifiantUnique>").contains("<urgence>true</urgence>")
            .contains("<lettreCle>Cs</lettreCle>").contains("<montantHonoraires>45000</montantHonoraires>")
            .contains("<coefficient>10</coefficient>").contains("<modePaiement>REMBOURSEMENT</modePaiement>")
    }

    @Test
    fun `a business rejection of the CNAM is a 422 business-rule and submit is reserved to services`() {
        cnam.enqueue(cnam.fault(CnamErrorCode.DELAI_DEPOT_DEPASSE, "Le bulletin a été déposé plus de 60 jours après la date des soins."))
        val rejected = send("POST", "/fhir/Claim/\$submit", service, claim.replace("\"stat\"", "\"normal\""))

        assertThat(rejected.statusCode()).isEqualTo(422)
        assertThat(issue(rejected)["code"].asString).isEqualTo("business-rule")
        assertThat(issue(rejected)["details"].asJsonObject["coding"].asJsonArray[0].asJsonObject["code"].asString).isEqualTo("DELAI_DEPOT_DEPASSE")

        cnam.enqueue(cnam.fault(CnamErrorCode.PRESTATAIRE_NON_CONVENTIONNE))
        assertThat(send("POST", "/fhir/Claim/\$submit", service, claim).statusCode()).isEqualTo(403)

        assertThat(send("POST", "/fhir/Claim/\$submit", medecin, claim).statusCode()).isEqualTo(403)
    }

    // --- POST /translate ---------------------------------------------------------------------------------------------

    @Test
    fun `translate returns the five representations and the applied patterns`() {
        val request = JsonObject().apply {
            addProperty("sourceContentType", "application/json")
            addProperty("messageType", "CHECK_COVERAGE_REQUEST")
            addProperty(
                "payload",
                """{"patientId":"0190a000-0000-7000-8000-000000000002","careDate":"2026-11-17","providerCode":"CNV-ETB-0001","prestationType":"CONSULTATION","beneficiaryRole":"INSURED"}""",
            )
        }.toString()

        val response = send("POST", "/translate", medecin, request, "application/json")

        assertThat(response.statusCode()).isEqualTo(200)
        assertThat(contentType(response)).startsWith("application/json")
        val body = json(response)
        assertThat(body["messageType"].asString).isEqualTo("CHECK_COVERAGE_REQUEST")
        assertThat(body["sourceContentType"].asString).isEqualTo("application/json")
        val representations = body["representations"].asJsonObject
        assertThat(representations.keySet()).containsExactlyInAnyOrder("soapXml", "xml", "json", "fhirJson", "protobuf")
        assertThat(representations["xml"].asString).startsWith("<verifierDroitsCNAM xmlns=\"http://nabd.tn/cnam/v1\"><identifiantUnique>1987654302<")
        assertThat(representations["json"].asJsonObject["prestationType"].asString).isEqualTo("CONSULTATION")
        assertThat(representations["fhirJson"].asJsonObject["resourceType"].asString).isEqualTo("CoverageEligibilityRequest")
        val protobuf = representations["protobuf"].asJsonObject
        assertThat(protobuf["messageName"].asString).isEqualTo("nabd.coverage.v1.CheckCoverageRequest")
        assertThat(protobuf["base64"].asString)
            .isEqualTo("CiQwMTkwYTAwMC0wMDAwLTcwMDAtODAwMC0wMDAwMDAwMDAwMDISCjIwMjYtMTEtMTcaDENOVi1FVEItMDAwMSABKAE=")
        assertThat(protobuf["json"].asJsonObject["prestationType"].asString).isEqualTo("PRESTATION_TYPE_CONSULTATION")
        assertThat(body["patterns"].asJsonArray.map { it.asJsonObject["name"].asString }).containsExactly(
            "NORMALIZER", "CONTENT_BASED_ROUTER", "CANONICAL_DATA_MODEL", "CONTENT_ENRICHER", "MESSAGE_TRANSLATOR", "ANTI_CORRUPTION_LAYER",
        )
        assertThat(body["durationMs"].asLong).isGreaterThanOrEqualTo(0)
        assertThat(response.body()).doesNotContain("\\u003c") // XML stays readable inside the JSON strings
        assertThat(cnam.requests).isEmpty()
    }

    @Test
    fun `translate errors are RFC 9457 problems`() {
        fun request(source: String, type: String, payload: String) = JsonObject().apply {
            addProperty("sourceContentType", source); addProperty("messageType", type); addProperty("payload", payload)
        }.toString()

        val missing = send("POST", "/translate", medecin, """{"sourceContentType":"application/json","payload":"{}"}""", "application/json")
        assertThat(missing.statusCode()).isEqualTo(400)
        assertThat(contentType(missing)).startsWith("application/problem+json")
        assertThat(json(missing)["type"].asString).isEqualTo("https://nabd.tn/problems/validation-error")
        assertThat(json(missing)["code"].asString).isEqualTo("VALIDATION_ERROR")
        assertThat(json(missing)["detail"].asString).isEqualTo("Le champ messageType est obligatoire.")
        assertThat(json(missing)["status"].asInt).isEqualTo(400)

        val unsupported = send("POST", "/translate", medecin, request("text/csv", "CHECK_COVERAGE_REQUEST", "a;b"), "application/json")
        assertThat(unsupported.statusCode()).isEqualTo(400)

        val mismatch = send("POST", "/translate", medecin, request("application/xml", "CHECK_COVERAGE_REQUEST", "<consulterDossierPatient xmlns=\"http://nabd.tn/cnam/v1\"><identifiantUnique>1987654301</identifiantUnique></consulterDossierPatient>"), "application/json")
        assertThat(mismatch.statusCode()).isEqualTo(422)
        assertThat(json(mismatch)["type"].asString).isEqualTo("https://nabd.tn/problems/untranslatable-message")
        assertThat(json(mismatch)["code"].asString).isEqualTo("UNTRANSLATABLE_MESSAGE")

        val anonymous = send("POST", "/translate", null, request("application/json", "CHECK_COVERAGE_REQUEST", "{}"), "application/json")
        assertThat(anonymous.statusCode()).isEqualTo(401)
        assertThat(contentType(anonymous)).startsWith("application/problem+json")
        assertThat(json(anonymous)["code"].asString).isEqualTo("UNAUTHENTICATED")

        val patient = send("POST", "/translate", TestTokens.token("patient", patientId = Fixtures.FATMA), request("application/json", "CHECK_COVERAGE_REQUEST", "{}"), "application/json")
        assertThat(patient.statusCode()).isEqualTo(403)
        assertThat(json(patient)["code"].asString).isEqualTo("FORBIDDEN")

        val nowhere = send("GET", "/nowhere", medecin)
        assertThat(nowhere.statusCode()).isEqualTo(404)
        assertThat(contentType(nowhere)).startsWith("application/problem+json")
    }
}
