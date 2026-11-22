package tn.nabd.hub

import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.context.properties.ConfigurationPropertiesScan
import org.springframework.boot.runApplication

/**
 * integration-hub (S5) — protocol mediation and translation service of the Nabd platform.
 * Anti-corruption layer around the legacy CNAM SOAP system, with HL7 FHIR R5 as canonical data model.
 */
@SpringBootApplication
@ConfigurationPropertiesScan
class IntegrationHubApplication

fun main(args: Array<String>) {
    runApplication<IntegrationHubApplication>(*args)
}
