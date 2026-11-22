package tn.nabd.hub.config

import org.apache.camel.ProducerTemplate
import org.springframework.boot.context.properties.ConfigurationProperties
import org.springframework.boot.web.servlet.FilterRegistrationBean
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.core.Ordered
import tn.nabd.hub.adapters.inbound.grpc.AuthServerInterceptor
import tn.nabd.hub.adapters.inbound.grpc.CoverageGrpcService
import tn.nabd.hub.adapters.inbound.grpc.GrpcServerLifecycle
import tn.nabd.hub.adapters.inbound.rest.SecurityFilter
import tn.nabd.hub.adapters.outbound.seed.SeedPatientDirectory
import tn.nabd.hub.adapters.outbound.soap.CamelCnamGateway
import tn.nabd.hub.adapters.outbound.soap.CnamCircuitBreaker
import tn.nabd.hub.adapters.outbound.soap.CnamResilienceSettings
import tn.nabd.hub.adapters.outbound.soap.CnamSoapHealth
import tn.nabd.hub.adapters.outbound.soap.CnamSoapMessageTranslator
import tn.nabd.hub.adapters.outbound.soap.CnamSoapTransport
import tn.nabd.hub.adapters.outbound.soap.CnamTransportSettings
import tn.nabd.hub.adapters.outbound.soap.CnamXmlCodec
import tn.nabd.hub.adapters.outbound.soap.SoapEnvelopeCodec
import tn.nabd.hub.adapters.outbound.soap.WsSecurityHeaderWriter
import tn.nabd.hub.adapters.outbound.soap.XmlSignatureVerifier
import tn.nabd.hub.application.CnamGateway
import tn.nabd.hub.application.CnamHealth
import tn.nabd.hub.application.CnamIdentityEnricher
import tn.nabd.hub.application.CoverageMediator
import tn.nabd.hub.application.PatientDirectory
import tn.nabd.hub.fhir.CanonicalFhirCodec
import tn.nabd.hub.fhir.CanonicalFhirValidator
import tn.nabd.hub.routes.AntiCorruptionLayerRoute
import tn.nabd.hub.routes.CircuitBreakerRoute
import tn.nabd.hub.routes.ContentEnricherRoute
import tn.nabd.hub.routes.DeadLetterChannelRoute
import tn.nabd.hub.routes.DeadLetterStore
import tn.nabd.hub.routes.MessageTranslatorRoute
import tn.nabd.hub.routes.NormalizerRoute
import tn.nabd.hub.security.JwtTokenVerifier
import tn.nabd.hub.security.TokenVerifier
import tn.nabd.hub.translate.MessageRepresentations
import tn.nabd.hub.translate.TranslationLab
import java.net.URI
import java.time.Clock
import java.time.Duration

/** Configuration of the hub, bound from environment variables (see `application.yml` and the README). */
@ConfigurationProperties("nabd")
data class HubProperties(
    val grpcPort: Int = 9082,
    val seedDataPath: String = "/app/seed/seed-data.yaml",
    val fhirValidationEnabled: Boolean = false,
    val cnam: Cnam = Cnam(),
    val security: Security = Security(),
) {
    data class Cnam(
        val soapUrl: String = "http://localhost:8081/ws/cnam",
        val wsUsername: String = "svc-hub",
        val wsPassword: String = "",
        val signingCertPath: String = "",
        val connectTimeout: Duration = Duration.ofSeconds(2),
        val requestTimeout: Duration = Duration.ofSeconds(5),
        val readAttempts: Int = 2,
        val retryBackoff: Duration = Duration.ofMillis(200),
        val circuitWindow: Int = 10,
        val circuitMinimumCalls: Int = 5,
        val circuitFailureRate: Float = 50f,
        val circuitOpenDuration: Duration = Duration.ofSeconds(30),
    )

    data class Security(
        val issuer: String = "http://localhost:8000/auth/realms/nabd",
        val jwksUrl: String = "http://localhost:8000/auth/realms/nabd/protocol/openid-connect/certs",
        val audience: String = "nabd-api",
    )
}

/** Composition root: wires the framework-free domain, application and adapter classes (hexagonal architecture). */
@Configuration(proxyBeanMethods = false)
class HubConfiguration {

    @Bean
    fun clock(): Clock = Clock.systemUTC()

    // --- Canonical model ---------------------------------------------------------------------------------------------

    @Bean
    fun canonicalFhirCodec(clock: Clock) = CanonicalFhirCodec(clock)

    @Bean
    fun canonicalFhirValidator() = CanonicalFhirValidator()

    // --- Outbound: patient directory (seed data) ---------------------------------------------------------------------

    @Bean
    fun patientDirectory(properties: HubProperties): PatientDirectory = SeedPatientDirectory.load(
        properties.seedDataPath,
        // Fallbacks for local runs from the service directory or from the repository root.
        "../../contracts/seed/seed-data.yaml",
        "contracts/seed/seed-data.yaml",
    )

    @Bean
    fun cnamIdentityEnricher(directory: PatientDirectory) = CnamIdentityEnricher(directory)

    // --- Outbound: CNAM SOAP (anti-corruption layer) -----------------------------------------------------------------

    @Bean
    fun cnamXmlCodec() = CnamXmlCodec()

    @Bean
    fun soapEnvelopeCodec(xml: CnamXmlCodec, properties: HubProperties, clock: Clock) =
        SoapEnvelopeCodec(xml, WsSecurityHeaderWriter(properties.cnam.wsUsername, properties.cnam.wsPassword, clock))

    @Bean
    fun cnamSoapMessageTranslator(xml: CnamXmlCodec, envelopes: SoapEnvelopeCodec, properties: HubProperties) =
        CnamSoapMessageTranslator(xml, envelopes, XmlSignatureVerifier.fromCertificateFile(properties.cnam.signingCertPath))

    @Bean
    fun cnamSoapTransport(properties: HubProperties) = CnamSoapTransport(
        CnamTransportSettings(URI(properties.cnam.soapUrl), properties.cnam.connectTimeout, properties.cnam.requestTimeout),
        callerDeadline = tn.nabd.hub.adapters.inbound.grpc.GrpcCallDeadline::remaining,
    )

    @Bean
    fun cnamCircuitBreaker(properties: HubProperties) = CnamCircuitBreaker(
        CnamResilienceSettings(
            readAttempts = properties.cnam.readAttempts,
            retryBackoff = properties.cnam.retryBackoff,
            slidingWindowSize = properties.cnam.circuitWindow,
            minimumNumberOfCalls = properties.cnam.circuitMinimumCalls,
            failureRateThreshold = properties.cnam.circuitFailureRate,
            openDuration = properties.cnam.circuitOpenDuration,
        ),
    )

    @Bean
    fun cnamHealth(transport: CnamSoapTransport, breaker: CnamCircuitBreaker): CnamHealth = CnamSoapHealth(transport, breaker)

    @Bean
    fun cnamGateway(producer: ProducerTemplate, codec: CanonicalFhirCodec): CnamGateway = CamelCnamGateway(producer, codec)

    // --- Camel routes, one builder per pattern -----------------------------------------------------------------------

    @Bean
    fun antiCorruptionLayerRoute(
        codec: CanonicalFhirCodec,
        soap: CnamSoapMessageTranslator,
        validator: CanonicalFhirValidator,
        properties: HubProperties,
    ) = AntiCorruptionLayerRoute(codec, soap, validator.takeIf { properties.fhirValidationEnabled })

    @Bean
    fun contentEnricherRoute(codec: CanonicalFhirCodec, enricher: CnamIdentityEnricher) = ContentEnricherRoute(codec, enricher)

    @Bean
    fun circuitBreakerRoute(transport: CnamSoapTransport, breaker: CnamCircuitBreaker) = CircuitBreakerRoute(transport, breaker)

    @Bean
    fun deadLetterStore() = DeadLetterStore()

    @Bean
    fun deadLetterChannelRoute(store: DeadLetterStore, clock: Clock) = DeadLetterChannelRoute(store, clock)

    @Bean
    fun messageRepresentations(xml: CnamXmlCodec, envelopes: SoapEnvelopeCodec, soap: CnamSoapMessageTranslator) =
        MessageRepresentations(xml, envelopes, soap)

    @Bean
    fun normalizerRoute(codec: CanonicalFhirCodec, representations: MessageRepresentations) = NormalizerRoute(codec, representations)

    @Bean
    fun messageTranslatorRoute(codec: CanonicalFhirCodec, representations: MessageRepresentations) =
        MessageTranslatorRoute(codec, representations)

    // --- Application -------------------------------------------------------------------------------------------------

    @Bean
    fun coverageMediator(cnam: CnamGateway, clock: Clock) = CoverageMediator(cnam, clock)

    @Bean
    fun translationLab(producer: ProducerTemplate) = TranslationLab(producer)

    // --- Inbound: security, HTTP, gRPC -------------------------------------------------------------------------------

    @Bean
    fun tokenVerifier(properties: HubProperties): TokenVerifier =
        JwtTokenVerifier.forJwksUrl(properties.security.jwksUrl, properties.security.issuer, properties.security.audience)

    @Bean
    fun securityFilter(tokens: TokenVerifier): FilterRegistrationBean<SecurityFilter> =
        FilterRegistrationBean(SecurityFilter(tokens)).apply {
            order = Ordered.HIGHEST_PRECEDENCE + 10
            addUrlPatterns("/*")
        }

    @Bean
    fun grpcServer(mediator: CoverageMediator, tokens: TokenVerifier, properties: HubProperties) =
        GrpcServerLifecycle(properties.grpcPort, CoverageGrpcService(mediator), AuthServerInterceptor(tokens))
}
