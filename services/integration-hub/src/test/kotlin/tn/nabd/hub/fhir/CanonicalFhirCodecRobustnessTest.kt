package tn.nabd.hub.fhir

import org.assertj.core.api.Assertions.assertThatThrownBy
import org.hl7.fhir.r5.model.Claim
import org.hl7.fhir.r5.model.ClaimResponse
import org.hl7.fhir.r5.model.Condition
import org.hl7.fhir.r5.model.CoverageEligibilityResponse
import org.hl7.fhir.r5.model.Resource
import org.junit.jupiter.api.Test
import tn.nabd.hub.Fixtures
import tn.nabd.hub.domain.BusinessMessage
import tn.nabd.hub.domain.UntranslatableMessageException
import java.math.BigDecimal

/** Odd but well-formed FHIR payloads are « untranslatable » (HTTP 422 / 400), never an unexpected server error. */
class CanonicalFhirCodecRobustnessTest {

    private val codec = CanonicalFhirCodec(Fixtures.CLOCK)

    private inline fun <reified T : Resource> assertUntranslatable(message: BusinessMessage, corrupt: (T) -> Unit) {
        val canonical = codec.toCanonical(message)
        corrupt(canonical.resource as T)

        assertThatThrownBy { codec.fromCanonical(canonical) }.isInstanceOf(UntranslatableMessageException::class.java)
    }

    @Test
    fun `a fractional number of medicine boxes is untranslatable`() =
        assertUntranslatable<Claim>(Fixtures.careSheetRequest) { it.item.last().quantity.value = BigDecimal("1.5") }

    @Test
    fun `a fractional reimbursement rate is untranslatable`() =
        assertUntranslatable<ClaimResponse>(Fixtures.careSheet) { claim ->
            claim.itemFirstRep.adjudication.first { it.hasQuantity() }.quantity.value = BigDecimal("70.5")
        }

    @Test
    fun `a response without creation date is untranslatable`() =
        assertUntranslatable<CoverageEligibilityResponse>(Fixtures.coverageFatma) { it.createdElement = null }

    @Test
    fun `a non-numeric APCI code is untranslatable`() =
        assertUntranslatable<CoverageEligibilityResponse>(Fixtures.coverageFatma) { response ->
            val condition = response.contained.filterIsInstance<Condition>().first()
            condition.code.coding.first { it.system == NabdSystems.APCI }.code = "onze"
        }
}
