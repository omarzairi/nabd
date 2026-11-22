package tn.nabd.hub.fhir

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.MethodSource
import org.junit.jupiter.api.Test
import tn.nabd.hub.Fixtures
import tn.nabd.hub.domain.BusinessMessage

/** The resources the hub produces are valid FHIR R5 (HAPI instance validator, offline R5 core package). */
class CanonicalFhirValidatorTest {

    private val codec = CanonicalFhirCodec(Fixtures.CLOCK)

    companion object {
        private val validator = CanonicalFhirValidator()

        @JvmStatic
        fun messages(): List<BusinessMessage> = Fixtures.allMessages
    }

    @ParameterizedTest
    @MethodSource("messages")
    fun `canonical resources are valid FHIR R5`(message: BusinessMessage) {
        val resource = codec.toCanonical(message).resource

        assertThat(validator.errors(resource)).isEmpty()
    }

    @Test
    fun `the Patient resource of the REST facade is valid FHIR R5`() {
        assertThat(validator.errors(codec.patientResource(Fixtures.record))).isEmpty()
    }

    @Test
    fun `the validator detects an invalid resource`() {
        // status, purpose, patient, created, request, outcome and insurer are mandatory (1..1) in FHIR R5.
        val invalid = org.hl7.fhir.r5.model.CoverageEligibilityResponse().apply { disposition = "incomplet" }

        assertThat(validator.errors(invalid)).isNotEmpty()
    }
}
