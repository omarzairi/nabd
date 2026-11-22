package tn.nabd.hub.routes

import tn.nabd.hub.adapters.outbound.soap.CnamCircuitBreaker
import tn.nabd.hub.adapters.outbound.soap.CnamSoapTransport
import tn.nabd.hub.adapters.outbound.soap.SoapRequest
import tn.nabd.hub.domain.CnamUnavailableException
import tn.nabd.hub.domain.IntegrationPattern

/**
 * **Circuit Breaker** step of the anti-corruption layer: the only place where the hub talks to the CNAM over
 * the network. Timeouts are explicit, idempotent reads are retried with backoff, and after too many technical
 * failures the circuit opens and calls fail fast (gRPC `UNAVAILABLE`, HTTP 503) until the CNAM recovers.
 */
class CircuitBreakerRoute(
    private val transport: CnamSoapTransport,
    private val breaker: CnamCircuitBreaker,
) : HubRouteBuilder() {

    override fun configure() {
        quietErrorHandler()

        from(HubRoutes.CIRCUIT_BREAKER)
            .routeId("circuit-breaker.cnam-soap")
            .process { exchange ->
                val request = exchange.body<SoapRequest>()
                exchange.applied(
                    IntegrationPattern.CIRCUIT_BREAKER,
                    "Appel SOAP ${request.operation.soapName} protégé (délai, réessai des lectures idempotentes, disjoncteur).",
                )
                exchange.message.body = breaker.execute(request.operation) {
                    val reply = transport.send(request)
                    // A 5xx that is not a SOAP message (proxy error page…) is a technical failure of the CNAM.
                    if (reply.status >= 500 && !reply.body.contains("Envelope")) {
                        throw CnamUnavailableException("Le service SOAP de la CNAM a répondu HTTP ${reply.status}.")
                    }
                    reply
                }
            }
    }
}
