package tn.nabd.hub.routes

import org.apache.camel.AggregationStrategy
import tn.nabd.hub.application.CnamIdentityEnricher
import tn.nabd.hub.application.InsuredRecord
import tn.nabd.hub.domain.IntegrationPattern
import tn.nabd.hub.fhir.CanonicalFhirCodec
import tn.nabd.hub.fhir.CanonicalMessage

/**
 * **Content Enricher** (EIP), with Camel's `enrich` DSL: the canonical message is completed with data fetched
 * from another resource — the patient directory — so that it identifies the patient on both sides
 * (platform id for the modern protocols, CNAM unique identifier for the legacy one).
 */
class ContentEnricherRoute(
    private val codec: CanonicalFhirCodec,
    private val enricher: CnamIdentityEnricher,
) : HubRouteBuilder() {

    override fun configure() {
        quietErrorHandler()

        from(HubRoutes.CONTENT_ENRICHER)
            .routeId("content-enricher.cnam-identity")
            .enrich(HubRoutes.PATIENT_DIRECTORY_LOOKUP, mergeDirectoryRecord)

        from(HubRoutes.PATIENT_DIRECTORY_LOOKUP)
            .routeId("content-enricher.patient-directory-lookup")
            .process { exchange ->
                val canonical = exchange.body<CanonicalMessage>()
                exchange.message.body = enricher.lookup(codec.fromCanonical(canonical).patient)
            }
    }

    private val mergeDirectoryRecord = AggregationStrategy { message, resource ->
        val original = message ?: error("Le Content Enricher attend un message à enrichir.")
        val canonical = original.body<CanonicalMessage>()
        val record = resource?.message?.getBody(InsuredRecord::class.java)
        original.message.body = codec.toCanonical(enricher.merge(codec.fromCanonical(canonical), record))
        original.applied(
            IntegrationPattern.CONTENT_ENRICHER,
            "Correspondance identifiant plateforme ↔ identifiant unique CNAM ajoutée depuis l'annuaire des patients.",
        )
        original
    }
}
