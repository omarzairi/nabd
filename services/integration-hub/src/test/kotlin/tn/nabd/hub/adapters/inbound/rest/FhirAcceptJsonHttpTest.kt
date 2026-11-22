package tn.nabd.hub.adapters.inbound.rest

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import tn.nabd.hub.Fixtures

/** Generic HTTP clients ask for `application/json`: the FHIR endpoints serve them, still as `application/fhir+json`. */
class FhirAcceptJsonHttpTest : HttpApiTestBase() {

    @Test
    fun `FHIR endpoints accept Accept application-json`() {
        cnam.enqueue(cnam.okFor(Fixtures.record))
        val read = send("GET", "/fhir/Patient/${Fixtures.AHMED}", medecin, accept = "application/json")

        cnam.enqueue(cnam.ok(Fixtures.wsdlExample("verifierDroitsCNAM-response.xml")))
        val check = send("POST", CHECK, medecin, eligibilityRequestFor(Fixtures.FATMA), accept = "application/json")

        assertThat(read.statusCode()).isEqualTo(200)
        assertThat(contentType(read)).startsWith("application/fhir+json")
        assertThat(check.statusCode()).isEqualTo(200)
        assertThat(contentType(check)).startsWith("application/fhir+json")
    }

    @Test
    fun `errors are still OperationOutcome for such clients`() {
        val response = send("GET", "/fhir/Patient/not-a-uuid", medecin, accept = "application/json")

        assertThat(response.statusCode()).isEqualTo(400)
        assertThat(json(response)["resourceType"].asString).isEqualTo("OperationOutcome")
    }
}
