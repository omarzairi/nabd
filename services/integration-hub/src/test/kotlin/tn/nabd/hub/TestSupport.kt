package tn.nabd.hub

import com.nimbusds.jose.JOSEObjectType
import com.nimbusds.jose.JWSAlgorithm
import com.nimbusds.jose.JWSHeader
import com.nimbusds.jose.crypto.RSASSASigner
import com.nimbusds.jose.jwk.JWKSet
import com.nimbusds.jose.jwk.RSAKey
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator
import com.nimbusds.jose.jwk.source.ImmutableJWKSet
import com.nimbusds.jose.proc.SecurityContext
import com.nimbusds.jwt.JWTClaimsSet
import com.nimbusds.jwt.SignedJWT
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.apache.camel.CamelContext
import org.apache.camel.impl.DefaultCamelContext
import tn.nabd.hub.adapters.outbound.soap.CamelCnamGateway
import tn.nabd.hub.adapters.outbound.soap.CnamCircuitBreaker
import tn.nabd.hub.adapters.outbound.soap.CnamJaxbTranslator
import tn.nabd.hub.adapters.outbound.soap.CnamResilienceSettings
import tn.nabd.hub.adapters.outbound.soap.CnamSoapMessageTranslator
import tn.nabd.hub.adapters.outbound.soap.CnamSoapTransport
import tn.nabd.hub.adapters.outbound.soap.CnamTransportSettings
import tn.nabd.hub.adapters.outbound.soap.CnamXmlCodec
import tn.nabd.hub.adapters.outbound.soap.SoapEnvelopeCodec
import tn.nabd.hub.adapters.outbound.soap.WsSecurityHeaderWriter
import tn.nabd.hub.adapters.outbound.soap.XmlSignatureVerifier
import tn.nabd.hub.application.CnamIdentityEnricher
import tn.nabd.hub.application.CoverageMediator
import tn.nabd.hub.domain.BusinessMessage
import tn.nabd.hub.domain.CnamErrorCode
import tn.nabd.hub.fhir.CanonicalFhirCodec
import tn.nabd.hub.routes.AntiCorruptionLayerRoute
import tn.nabd.hub.routes.CircuitBreakerRoute
import tn.nabd.hub.routes.ContentEnricherRoute
import tn.nabd.hub.routes.DeadLetterChannelRoute
import tn.nabd.hub.routes.DeadLetterStore
import tn.nabd.hub.routes.MessageTranslatorRoute
import tn.nabd.hub.routes.NormalizerRoute
import tn.nabd.hub.security.JwtTokenVerifier
import tn.nabd.hub.translate.MessageRepresentations
import tn.nabd.hub.translate.TranslationLab
import java.net.URI
import java.time.Duration
import java.time.Instant
import java.util.Date
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit

/** Local Keycloak stand-in: an RSA key, its JWKS and a token mint (tests validate tokens against a test key). */
object TestTokens {
    const val ISSUER = "http://localhost:8000/auth/realms/nabd"
    const val AUDIENCE = "nabd-api"

    val key: RSAKey = RSAKeyGenerator(2048).keyID("test-key").generate()
    private val otherKey: RSAKey = RSAKeyGenerator(2048).keyID("test-key").generate()

    val verifier = JwtTokenVerifier(ImmutableJWKSet<SecurityContext>(JWKSet(key.toPublicJWK())), ISSUER, AUDIENCE)

    fun token(
        vararg roles: String,
        patientId: String? = null,
        issuer: String = ISSUER,
        audience: String = AUDIENCE,
        expiresAt: Instant = Instant.now().plusSeconds(300),
        azp: String = "svc-orchestrator",
        signedWithForeignKey: Boolean = false,
    ): String {
        val claims = JWTClaimsSet.Builder()
            .subject("test-subject")
            .issuer(issuer)
            .audience(audience)
            .expirationTime(Date.from(expiresAt))
            .issueTime(Date())
            .claim("realm_access", mapOf("roles" to roles.toList()))
            .claim("azp", azp)
            .apply { patientId?.let { claim("patient_id", it) } }
            .build()
        val jwt = SignedJWT(JWSHeader.Builder(JWSAlgorithm.RS256).keyID("test-key").type(JOSEObjectType.JWT).build(), claims)
        jwt.sign(RSASSASigner(if (signedWithForeignKey) otherKey else key))
        return jwt.serialize()
    }

    fun service(): String = token("service")
}

/** SOAP stub of `cnam-soap` (OkHttp MockWebServer) replaying the contract examples. */
class CnamStub : AutoCloseable {
    val server = MockWebServer()
    private val xml = CnamXmlCodec()
    private val envelopes = SoapEnvelopeCodec(xml)
    val requests = CopyOnWriteArrayList<RecordedRequest>()
    private val queue = java.util.concurrent.LinkedBlockingDeque<MockResponse>()

    /** When set, every request gets this answer once the queue is empty. */
    @Volatile
    var fallback: MockResponse? = null

    init {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                requests += request
                return queue.poll() ?: fallback ?: MockResponse.Builder().code(404).body("no stubbed response").build()
            }
        }
        server.start()
    }

    val url: String get() = server.url("/ws/cnam").toString()

    fun enqueue(response: MockResponse) = queue.add(response)

    /** Forgets recorded requests and stubbed answers (stub shared by several test classes). */
    fun reset() {
        queue.clear()
        requests.clear()
        fallback = null
    }

    /** HTTP 200 with the given element of `cnam.xsd` (contract example file content or generated XML). */
    fun ok(payloadXml: String): MockResponse =
        MockResponse.Builder().code(200).addHeader("Content-Type", "text/xml; charset=utf-8").body(envelopes.wrap(stripProlog(payloadXml))).build()

    fun okFor(message: BusinessMessage): MockResponse = ok(xml.toXml(CnamJaxbTranslator.toJaxb(message)))

    /** HTTP 500 with a complete SOAP envelope (e.g. `fault-droits-fermes.soap11.xml`). */
    fun rawFault(envelopeXml: String): MockResponse =
        MockResponse.Builder().code(500).addHeader("Content-Type", "text/xml; charset=utf-8").body(envelopeXml).build()

    /** HTTP 500 SOAP fault carrying a `cnamFault` detail. */
    fun fault(code: CnamErrorCode, message: String = "Rejet métier $code.", cnamIdentifier: String? = null): MockResponse {
        val detail = xml.toXml(CnamJaxbTranslator.faultOf(code, message, cnamIdentifier, Fixtures.NOW))
        return rawFault(envelopes.faultEnvelope(message, detail))
    }

    /** HTTP 500 SOAP fault whose detail is a contract example (e.g. `fault-assure-inconnu.xml`). */
    fun faultWithDetail(detailXml: String): MockResponse = rawFault(envelopes.faultEnvelope("Faute CNAM", stripProlog(detailXml)))

    /** An answer that arrives after [delay]: used to trigger the request timeout. */
    fun slow(delay: Duration): MockResponse =
        MockResponse.Builder().code(200).body(envelopes.wrap("<late/>")).headersDelay(delay.toMillis(), TimeUnit.MILLISECONDS).build()

    fun lastBody(): String = requests.last().body?.utf8().orEmpty()

    private fun stripProlog(xmlText: String) = xmlText.replace(Regex("<\\?xml[^>]*\\?>"), "").replace(Regex("(?s)<!--.*?-->"), "").trim()

    override fun close() = server.close()
}

/**
 * The whole mediation stack without Spring: Camel routes, translators, circuit breaker, pointing at a [CnamStub].
 * Mirrors `HubConfiguration`.
 */
class TestHub(
    cnamUrl: String,
    requestTimeout: Duration = Duration.ofSeconds(5),
    resilience: CnamResilienceSettings = CnamResilienceSettings(readAttempts = 1),
    wsPassword: String = "demo-password",
    clock: java.time.Clock = Fixtures.CLOCK,
) : AutoCloseable {

    constructor(
        stub: CnamStub,
        requestTimeout: Duration = Duration.ofSeconds(5),
        resilience: CnamResilienceSettings = CnamResilienceSettings(readAttempts = 1),
    ) : this(stub.url, requestTimeout, resilience)

    val codec = CanonicalFhirCodec(clock)
    val xml = CnamXmlCodec()
    val envelopes = SoapEnvelopeCodec(xml, WsSecurityHeaderWriter("svc-hub", wsPassword, clock))
    val soap = CnamSoapMessageTranslator(xml, envelopes, XmlSignatureVerifier())
    val transport = CnamSoapTransport(
        CnamTransportSettings(URI(cnamUrl), Duration.ofSeconds(2), requestTimeout),
        tn.nabd.hub.adapters.inbound.grpc.GrpcCallDeadline::remaining,
    )
    val breaker = CnamCircuitBreaker(resilience)
    val deadLetters = DeadLetterStore()
    val representations = MessageRepresentations(xml, envelopes, soap)

    val camel: CamelContext = DefaultCamelContext().apply {
        addRoutes(AntiCorruptionLayerRoute(codec, soap))
        addRoutes(ContentEnricherRoute(codec, CnamIdentityEnricher(Fixtures.directory)))
        addRoutes(CircuitBreakerRoute(transport, breaker))
        addRoutes(DeadLetterChannelRoute(deadLetters, clock))
        addRoutes(NormalizerRoute(codec, representations))
        addRoutes(MessageTranslatorRoute(codec, representations))
        start()
    }

    private val producer = camel.createProducerTemplate()
    val gateway = CamelCnamGateway(producer, codec)
    val mediator = CoverageMediator(gateway, clock)
    val lab = TranslationLab(producer)

    override fun close() = camel.stop()
}

/** `CoverageService` over an in-process gRPC server in front of a [TestHub], with a token-bearing client stub. */
class GrpcHarness(hub: TestHub) : AutoCloseable {
    private val name = io.grpc.inprocess.InProcessServerBuilder.generateName()
    private val server = tn.nabd.hub.adapters.inbound.grpc.GrpcServerLifecycle(
        0,
        tn.nabd.hub.adapters.inbound.grpc.CoverageGrpcService(hub.mediator),
        tn.nabd.hub.adapters.inbound.grpc.AuthServerInterceptor(TestTokens.verifier),
    ) { io.grpc.inprocess.InProcessServerBuilder.forName(name).directExecutor() }.also { it.start() }
    val channel: io.grpc.ManagedChannel = io.grpc.inprocess.InProcessChannelBuilder.forName(name).directExecutor().build()

    fun stub(token: String = TestTokens.service()): nabd.coverage.v1.CoverageServiceGrpc.CoverageServiceBlockingStub {
        val headers = io.grpc.Metadata().apply {
            put(io.grpc.Metadata.Key.of("authorization", io.grpc.Metadata.ASCII_STRING_MARSHALLER), "Bearer $token")
        }
        return nabd.coverage.v1.CoverageServiceGrpc.newBlockingStub(channel)
            .withInterceptors(io.grpc.stub.MetadataUtils.newAttachHeadersInterceptor(headers))
    }

    override fun close() {
        channel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS)
        server.stop()
    }

    companion object {
        fun statusOf(call: () -> Any): io.grpc.StatusRuntimeException =
            org.assertj.core.api.Assertions.catchThrowableOfType(io.grpc.StatusRuntimeException::class.java) { call() }

        fun errorInfo(error: io.grpc.StatusRuntimeException): com.google.rpc.ErrorInfo =
            io.grpc.protobuf.StatusProto.fromThrowable(error)!!.detailsList
                .first { it.`is`(com.google.rpc.ErrorInfo::class.java) }.unpack(com.google.rpc.ErrorInfo::class.java)

        fun checkRequest(patientId: String = Fixtures.FATMA): nabd.coverage.v1.CoverageOuterClass.CheckCoverageRequest =
            nabd.coverage.v1.CoverageOuterClass.CheckCoverageRequest.newBuilder()
                .setPatientId(patientId)
                .setCareDate("2026-11-17")
                .setProviderCode("CNV-ETB-0001")
                .setPrestationType(nabd.coverage.v1.CoverageOuterClass.PrestationType.PRESTATION_TYPE_CONSULTATION)
                .build()
    }
}
