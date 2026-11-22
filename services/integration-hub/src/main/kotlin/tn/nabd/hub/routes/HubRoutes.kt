package tn.nabd.hub.routes

import org.apache.camel.CamelExecutionException
import org.apache.camel.Exchange
import org.apache.camel.builder.RouteBuilder
import tn.nabd.hub.domain.HubException
import tn.nabd.hub.domain.IntegrationPattern

/**
 * Endpoints and route ids of the mediation routes. Every route id starts with the Enterprise Integration
 * Pattern it implements, so that the patterns can be read off the Camel context (and off the traces).
 */
object HubRoutes {
    const val ANTI_CORRUPTION_LAYER = "direct:anti-corruption-layer.cnam-soap"
    const val CONTENT_ENRICHER = "direct:content-enricher.cnam-identity"
    const val PATIENT_DIRECTORY_LOOKUP = "direct:content-enricher.patient-directory-lookup"
    const val CIRCUIT_BREAKER = "direct:circuit-breaker.cnam-soap"
    const val DEAD_LETTER_CHANNEL = "seda:dead-letter-channel.cnam-replies"
    const val TRANSLATION_LAB = "direct:translation-lab"
    const val NORMALIZER = "direct:normalizer.to-canonical-fhir"
    const val MESSAGE_TRANSLATOR_FAN_OUT = "direct:message-translator.canonical-to-all-representations"

    fun normalizerBranch(name: String) = "direct:normalizer.$name"

    /** Exchange header: source representation of a message submitted to the translation lab. */
    const val SOURCE_CONTENT_TYPE = "NabdSourceContentType"

    /** Exchange header: HTTP headers to propagate to the CNAM (W3C trace context, correlation id). */
    const val PROPAGATED_HEADERS = "NabdPropagatedHeaders"

    /** Exchange header set when a message is moved to the dead letter channel. */
    const val FAILURE_REASON = "NabdFailureReason"

    /** Exchange property: ordered list of the patterns applied to the message. */
    const val APPLIED_PATTERNS = "NabdAppliedPatterns"
}

/** One pattern applied to a message, as reported by the translation lab. */
data class AppliedPattern(val name: IntegrationPattern, val description: String)

/**
 * The failure a route ended with, as the hub knows it: Camel wraps what processors and aggregation strategies
 * throw (sometimes twice), the callers of the routes only care about the [HubException] underneath.
 */
fun CamelExecutionException.hubFailure(): RuntimeException =
    generateSequence<Throwable>(cause) { it.cause }.firstOrNull { it is HubException } as? RuntimeException
        ?: cause as? RuntimeException
        ?: this

/** The message body, which the hub routes always type explicitly. */
inline fun <reified T : Any> Exchange.body(): T =
    message.getBody(T::class.java) ?: error("Corps de message ${T::class.simpleName} attendu sur la route ${fromRouteId}.")

/** Records that [pattern] was applied to the message of this exchange (kept in execution order). */
fun Exchange.applied(pattern: IntegrationPattern, description: String) {
    @Suppress("UNCHECKED_CAST")
    val trace = getProperty(HubRoutes.APPLIED_PATTERNS) as? MutableList<AppliedPattern>
        ?: mutableListOf<AppliedPattern>().also { setProperty(HubRoutes.APPLIED_PATTERNS, it) }
    trace += AppliedPattern(pattern, description)
}

fun Exchange.appliedPatterns(): List<AppliedPattern> {
    @Suppress("UNCHECKED_CAST")
    return (getProperty(HubRoutes.APPLIED_PATTERNS) as? List<AppliedPattern>).orEmpty()
}

/**
 * Base of the hub routes: failures are business or technical outcomes that the inbound adapters translate and
 * log themselves, so Camel neither redelivers nor logs them (message bodies hold patient data).
 */
abstract class HubRouteBuilder : RouteBuilder() {
    protected fun quietErrorHandler() {
        errorHandler(defaultErrorHandler().maximumRedeliveries(0).logExhausted(false).logHandled(false))
    }
}
