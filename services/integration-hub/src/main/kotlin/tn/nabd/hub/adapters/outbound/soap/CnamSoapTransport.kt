package tn.nabd.hub.adapters.outbound.soap

import io.github.resilience4j.circuitbreaker.CallNotPermittedException
import io.github.resilience4j.circuitbreaker.CircuitBreaker
import io.github.resilience4j.circuitbreaker.CircuitBreakerConfig
import io.github.resilience4j.core.IntervalFunction
import io.github.resilience4j.retry.Retry
import io.github.resilience4j.retry.RetryConfig
import org.slf4j.LoggerFactory
import tn.nabd.hub.domain.CnamOperation
import tn.nabd.hub.domain.CnamTimeoutException
import tn.nabd.hub.domain.CnamUnavailableException
import java.io.IOException
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpConnectTimeoutException
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.net.http.HttpTimeoutException
import java.time.Duration

/** A SOAP request ready to be sent: the operation decides the `SOAPAction` and whether it may be retried. */
/**
 * The envelope is built anew for every attempt: a retried call must carry a fresh WS-Security nonce and timestamp,
 * the CNAM rejects a replayed UsernameToken.
 */
class SoapRequest(
    val operation: CnamOperation,
    val headers: Map<String, String> = emptyMap(),
    private val envelopeFactory: () -> String,
) {
    fun envelope(): String = envelopeFactory()
}

/** The raw HTTP reply of the CNAM (a SOAP fault comes back as HTTP 500). */
data class SoapReply(val operation: CnamOperation, val status: Int, val body: String) {
    /**
     * An HTTP error that carries no CNAM business fault (`cnamFault`): SOAP `Server` fault, WS-Security rejection,
     * proxy error page… The reply is still handed to the translator (which dead-letters it), but the circuit
     * breaker records it as a failure of the CNAM.
     */
    val isTechnicalFailure: Boolean get() = status >= 400 && !body.contains("cnamFault")
}

data class CnamTransportSettings(
    val endpoint: URI,
    val connectTimeout: Duration = Duration.ofSeconds(2),
    val requestTimeout: Duration = Duration.ofSeconds(5),
)

/** Plain HTTP transport of the SOAP 1.1 binding, with explicit timeouts on every outbound call (spec §10). */
class CnamSoapTransport(
    private val settings: CnamTransportSettings,
    /** Time the inbound caller still grants (gRPC deadline), or null: the CNAM call never outlives its caller. */
    private val callerDeadline: () -> Duration? = { null },
) {

    private val client: HttpClient = HttpClient.newBuilder()
        .version(HttpClient.Version.HTTP_1_1)
        .connectTimeout(settings.connectTimeout)
        .build()

    fun send(request: SoapRequest): SoapReply {
        val http = HttpRequest.newBuilder(settings.endpoint)
            .timeout(effectiveTimeout())
            .header("Content-Type", "text/xml; charset=utf-8")
            .header("SOAPAction", "\"${request.operation.soapAction}\"")
            .apply { request.headers.forEach { (name, value) -> header(name, value) } }
            .POST(HttpRequest.BodyPublishers.ofString(request.envelope(), Charsets.UTF_8))
            .build()
        try {
            val response = client.send(http, HttpResponse.BodyHandlers.ofString(Charsets.UTF_8))
            return SoapReply(request.operation, response.statusCode(), response.body())
        } catch (e: HttpConnectTimeoutException) {
            throw CnamUnavailableException("Le service SOAP de la CNAM est injoignable (délai de connexion dépassé).", e)
        } catch (e: HttpTimeoutException) {
            throw CnamTimeoutException("La CNAM n'a pas répondu dans le délai imparti (${settings.requestTimeout.toMillis()} ms).", e)
        } catch (e: IOException) {
            throw CnamUnavailableException("Le service SOAP de la CNAM est injoignable.", e)
        } catch (e: InterruptedException) {
            Thread.currentThread().interrupt()
            throw CnamUnavailableException("Appel à la CNAM interrompu.", e)
        }
    }

    private fun effectiveTimeout(): Duration {
        val remaining = callerDeadline() ?: return settings.requestTimeout
        if (remaining <= Duration.ZERO) {
            throw CnamTimeoutException("Le délai accordé par l'appelant est écoulé avant l'appel à la CNAM.")
        }
        return minOf(remaining, settings.requestTimeout)
    }

    /** Reachability probe for the readiness endpoint: any HTTP answer means the CNAM endpoint is up. */
    fun isReachable(timeout: Duration = Duration.ofSeconds(1)): Boolean = try {
        val probe = HttpRequest.newBuilder(settings.endpoint).timeout(timeout).GET().build()
        client.send(probe, HttpResponse.BodyHandlers.discarding())
        true
    } catch (e: IOException) {
        false
    } catch (e: InterruptedException) {
        Thread.currentThread().interrupt()
        false
    }
}

data class CnamResilienceSettings(
    /** Total attempts for idempotent reads (1 = no retry). Writes are never retried. */
    val readAttempts: Int = 2,
    val retryBackoff: Duration = Duration.ofMillis(200),
    val slidingWindowSize: Int = 10,
    val minimumNumberOfCalls: Int = 5,
    val failureRateThreshold: Float = 50f,
    val openDuration: Duration = Duration.ofSeconds(30),
)

/**
 * **Circuit Breaker** (Resilience4j) guarding the legacy CNAM endpoint, plus bounded retries with exponential
 * backoff and jitter for **idempotent reads only**.
 *
 * Only technical failures ([CnamUnavailableException], [CnamTimeoutException]) are recorded: a SOAP business
 * fault is a valid answer of the CNAM and never opens the circuit. When the circuit is open the call is rejected
 * immediately with [CnamUnavailableException] (`circuitOpen = true`) — the caller maps it to gRPC `UNAVAILABLE`.
 */
class CnamCircuitBreaker(private val settings: CnamResilienceSettings = CnamResilienceSettings()) {

    private val log = LoggerFactory.getLogger(javaClass)

    val circuitBreaker: CircuitBreaker = CircuitBreaker.of(
        NAME,
        CircuitBreakerConfig.custom()
            .slidingWindowType(CircuitBreakerConfig.SlidingWindowType.COUNT_BASED)
            .slidingWindowSize(settings.slidingWindowSize)
            .minimumNumberOfCalls(settings.minimumNumberOfCalls)
            .failureRateThreshold(settings.failureRateThreshold)
            .waitDurationInOpenState(settings.openDuration)
            .permittedNumberOfCallsInHalfOpenState(1)
            // Half-open on a timer, not on the next call: readiness recovers even when no traffic reaches the hub.
            .automaticTransitionFromOpenToHalfOpenEnabled(true)
            .recordException(::isTechnicalFailure)
            .recordResult { it is SoapReply && it.isTechnicalFailure }
            .build(),
    ).also { breaker ->
        breaker.eventPublisher.onStateTransition { event ->
            log.warn("Disjoncteur {} : {}", NAME, event.stateTransition)
        }
    }

    private val retry: Retry = Retry.of(
        "$NAME-reads",
        RetryConfig.custom<Any>()
            .maxAttempts(settings.readAttempts.coerceAtLeast(1))
            .intervalFunction(IntervalFunction.ofExponentialRandomBackoff(settings.retryBackoff, 2.0, 0.5))
            .retryOnException { isTechnicalFailure(it) && !(it is CnamUnavailableException && it.circuitOpen) }
            .retryOnResult { it is SoapReply && it.isTechnicalFailure }
            .build(),
    )

    val isOpen: Boolean get() = circuitBreaker.state == CircuitBreaker.State.OPEN

    /** Seconds a caller should wait before retrying (HTTP `Retry-After`). */
    val retryAfterSeconds: Long get() = settings.openDuration.toSeconds().coerceAtLeast(1)

    fun <T> execute(operation: CnamOperation, call: () -> T): T {
        val guarded = {
            try {
                circuitBreaker.executeSupplier(call)
            } catch (e: CallNotPermittedException) {
                throw CnamUnavailableException(
                    "Le service CNAM est momentanément indisponible (disjoncteur ouvert).", e, circuitOpen = true,
                )
            }
        }
        return if (operation.idempotentRead) retry.executeSupplier(guarded) else guarded()
    }

    private fun isTechnicalFailure(error: Throwable): Boolean =
        error is CnamUnavailableException || error is CnamTimeoutException

    companion object {
        const val NAME = "cnam-soap"
    }
}
