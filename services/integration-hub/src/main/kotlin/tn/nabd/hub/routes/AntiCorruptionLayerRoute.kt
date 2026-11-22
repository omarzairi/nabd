package tn.nabd.hub.routes

import org.apache.camel.Exchange
import org.apache.camel.ExchangePattern
import tn.nabd.hub.adapters.outbound.soap.CnamSoapMessageTranslator
import tn.nabd.hub.adapters.outbound.soap.SoapReply
import tn.nabd.hub.domain.CnamProtocolException
import tn.nabd.hub.domain.IntegrationPattern
import tn.nabd.hub.fhir.CanonicalFhirCodec
import tn.nabd.hub.fhir.CanonicalFhirValidator
import tn.nabd.hub.fhir.CanonicalMessage

/**
 * **Anti-Corruption Layer** (DDD) around the legacy CNAM SOAP system.
 *
 * ```
 * canonical request (FHIR R5)
 *   → Content Enricher      (platform patient id → CNAM unique identifier)
 *   → Message Translator    (canonical → SOAP 1.1 + WS-Security, French CNAM vocabulary)
 *   → Circuit Breaker       (timeout, retry of idempotent reads, circuit)
 *   → Message Translator    (SOAP reply / fault → canonical, or business fault)
 *   → Content Enricher      (CNAM unique identifier → platform patient id)
 * canonical response (FHIR R5)
 * ```
 * Nothing outside this route and its translators knows the CNAM vocabulary. A reply the layer cannot translate
 * is moved to the **Dead Letter Channel** and reported to the caller as a protocol error.
 */
class AntiCorruptionLayerRoute(
    private val codec: CanonicalFhirCodec,
    private val soap: CnamSoapMessageTranslator,
    private val validator: CanonicalFhirValidator? = null,
) : HubRouteBuilder() {

    override fun configure() {
        quietErrorHandler()

        onException(CnamProtocolException::class.java)
            .handled(false)
            .process { exchange ->
                val failure = exchange.getProperty(Exchange.EXCEPTION_CAUGHT, Throwable::class.java)
                exchange.message.setHeader(HubRoutes.FAILURE_REASON, failure?.message)
                exchange.applied(IntegrationPattern.DEAD_LETTER_CHANNEL, "Réponse CNAM intraduisible mise de côté pour analyse.")
            }
            .to(ExchangePattern.InOnly, HubRoutes.DEAD_LETTER_CHANNEL)

        from(HubRoutes.ANTI_CORRUPTION_LAYER)
            .routeId("anti-corruption-layer.cnam-soap")
            .to(HubRoutes.CONTENT_ENRICHER)
            .process(::translateToSoap).id("message-translator.canonical-to-cnam-soap")
            .to(HubRoutes.CIRCUIT_BREAKER)
            .process(::translateFromSoap).id("message-translator.cnam-soap-to-canonical")
            .to(HubRoutes.CONTENT_ENRICHER)
            .process(::validateCanonical).id("canonical-data-model.validate")
    }

    private fun translateToSoap(exchange: Exchange) {
        val canonical = exchange.body<CanonicalMessage>()
        val operation = canonical.type.operation
        @Suppress("UNCHECKED_CAST")
        val propagated = exchange.message.getHeader(HubRoutes.PROPAGATED_HEADERS) as? Map<String, String> ?: emptyMap()
        exchange.message.body = soap.toSoapRequest(operation, codec.fromCanonical(canonical), propagated)
        exchange.applied(
            IntegrationPattern.MESSAGE_TRANSLATOR,
            "Traduction du modèle canonique vers la requête SOAP ${operation.soapName} (WS-Security UsernameToken).",
        )
        exchange.applied(
            IntegrationPattern.ANTI_CORRUPTION_LAYER,
            "Le vocabulaire français de la CNAM reste confiné à la représentation SOAP/XML.",
        )
    }

    private fun translateFromSoap(exchange: Exchange) {
        val reply = exchange.body<SoapReply>()
        exchange.message.body = codec.toCanonical(soap.fromSoapReply(reply))
        exchange.applied(
            IntegrationPattern.MESSAGE_TRANSLATOR,
            "Traduction de la réponse SOAP ${reply.operation.soapName}Response vers le modèle canonique.",
        )
    }

    /** Optional (FHIR_VALIDATION_ENABLED): validates what the hub produces; a defect is logged, never fatal. */
    private fun validateCanonical(exchange: Exchange) {
        val canonical = exchange.body<CanonicalMessage>()
        exchange.applied(
            IntegrationPattern.CANONICAL_DATA_MODEL,
            "Représentation pivot en FHIR R5 (${canonical.resource.fhirType()}).",
        )
        val errors = validator?.errors(canonical.resource).orEmpty()
        if (errors.isNotEmpty()) {
            log.warn("Ressource canonique {} non conforme à FHIR R5 : {}", canonical.resource.fhirType(), errors.map { it.message })
        }
    }
}
