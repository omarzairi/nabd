package tn.nabd.hub.adapters.outbound.soap

import org.apache.camel.CamelExecutionException
import org.apache.camel.ProducerTemplate
import org.slf4j.MDC
import tn.nabd.hub.application.CnamGateway
import tn.nabd.hub.application.CnamHealth
import tn.nabd.hub.domain.BusinessMessage
import tn.nabd.hub.fhir.CanonicalFhirCodec
import tn.nabd.hub.fhir.CanonicalMessage
import tn.nabd.hub.routes.HubRoutes
import tn.nabd.hub.routes.hubFailure
import java.util.concurrent.atomic.AtomicReference

/**
 * Outbound adapter of the [CnamGateway] port: hands the canonical form of the request to the Camel route
 * `anti-corruption-layer.cnam-soap` and returns the business message decoded from the canonical reply.
 */
class CamelCnamGateway(
    private val producer: ProducerTemplate,
    private val codec: CanonicalFhirCodec,
) : CnamGateway {

    override fun exchange(request: BusinessMessage): BusinessMessage {
        val reply = try {
            producer.requestBodyAndHeader(
                HubRoutes.ANTI_CORRUPTION_LAYER,
                codec.toCanonical(request),
                HubRoutes.PROPAGATED_HEADERS,
                propagatedHeaders(),
            )
        } catch (e: CamelExecutionException) {
            throw e.hubFailure()
        }
        return codec.fromCanonical(reply as CanonicalMessage)
    }

    /** W3C trace context and correlation id of the inbound request, forwarded to the CNAM as HTTP headers. */
    private fun propagatedHeaders(): Map<String, String> = buildMap {
        MDC.get(MDC_TRACEPARENT)?.let { put("traceparent", it) }
        MDC.get(MDC_CORRELATION_ID)?.let { put("X-Correlation-Id", it) }
    }

    companion object {
        const val MDC_TRACEPARENT = "traceparent"
        const val MDC_CORRELATION_ID = "correlation_id"
    }
}

/** Readiness view of the CNAM dependency; the reachability probe is cached to keep `/health/ready` cheap. */
class CnamSoapHealth(
    private val transport: CnamSoapTransport,
    private val breaker: CnamCircuitBreaker,
    private val cacheMillis: Long = 5_000,
    private val now: () -> Long = System::currentTimeMillis,
) : CnamHealth {

    private val lastProbe = AtomicReference<Pair<Long, Boolean>>(null)

    override fun isReachable(): Boolean {
        lastProbe.get()?.let { (at, reachable) -> if (now() - at < cacheMillis) return reachable }
        return transport.isReachable().also { lastProbe.set(now() to it) }
    }

    override fun isCircuitOpen(): Boolean = breaker.isOpen

    override fun retryAfterSeconds(): Long = breaker.retryAfterSeconds
}
