package tn.nabd.hub.fhir

import org.assertj.core.api.Assertions.assertThat
import org.hl7.fhir.r5.model.Bundle
import org.hl7.fhir.r5.model.ClaimResponse
import org.hl7.fhir.r5.model.Coverage
import org.hl7.fhir.r5.model.CoverageEligibilityResponse
import org.hl7.fhir.r5.model.ExplanationOfBenefit
import org.hl7.fhir.r5.model.Patient
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.MethodSource
import tn.nabd.hub.Fixtures
import tn.nabd.hub.domain.BusinessMessage
import tn.nabd.hub.domain.ClosureReason
import tn.nabd.hub.domain.CnamErrorCode
import tn.nabd.hub.domain.CoverageResult
import tn.nabd.hub.domain.CoverageStatus
import tn.nabd.hub.domain.PatientRef
import tn.nabd.hub.domain.UntranslatableMessageException
import java.math.BigDecimal

/** Canonical Data Model: business messages ↔ FHIR R5 resources (contracts/fhir/mapping-cnam.md). */
class CanonicalFhirCodecTest {

    private val codec = CanonicalFhirCodec(Fixtures.CLOCK)

    companion object {
        @JvmStatic
        fun messages(): List<BusinessMessage> = Fixtures.allMessages
    }

    @ParameterizedTest
    @MethodSource("messages")
    fun `every business message survives the canonical model without field loss`(message: BusinessMessage) {
        val canonical = codec.toCanonical(message)

        assertThat(codec.fromCanonical(canonical)).isEqualTo(message)
    }

    @ParameterizedTest
    @MethodSource("messages")
    fun `the canonical resource survives FHIR JSON serialisation`(message: BusinessMessage) {
        val canonical = codec.toCanonical(message)
        val json = FhirJson.encode(canonical.resource)

        assertThat(codec.fromCanonical(canonical.type, FhirJson.parse(json))).isEqualTo(message)
    }

    @Test
    fun `DroitsAssurance becomes a CoverageEligibilityResponse with the ceiling in decimal TND`() {
        val response = codec.toCanonical(Fixtures.coverageFatma).resource as CoverageEligibilityResponse

        val insurance = response.insuranceFirstRep
        assertThat(insurance.inforce).isTrue()
        assertThat(insurance.benefitPeriod.startElement.valueAsString).isEqualTo("2026-01-01")
        assertThat(insurance.benefitPeriod.endElement.valueAsString).isEqualTo("2026-12-31")
        val item = insurance.itemFirstRep
        assertThat(item.category.codingFirstRep.system).isEqualTo("https://nabd.tn/fhir/CodeSystem/cnam-type-prestation")
        assertThat(item.category.codingFirstRep.code).isEqualTo("CONSULTATION")
        assertThat(item.benefit[0].allowedMoney.value).isEqualTo(BigDecimal("450.000"))
        assertThat(item.benefit[0].allowedMoney.currency).isEqualTo("TND")
        assertThat(item.benefit[0].usedMoney.value).isEqualTo(BigDecimal("180.000"))
        assertThat(item.benefit[1].allowedUnsignedIntType.value).isEqualTo(30)
        assertThat(response.patient.identifier.value).isEqualTo("1987654302")
        assertThat(response.patient.reference).isEqualTo("Patient/${Fixtures.FATMA}")

        val coverage = response.contained.filterIsInstance<Coverage>().single()
        assertThat(coverage.period.endElement.valueAsString).isEqualTo("2026-12-31")
        assertThat(coverage.class_.map { it.value.value }).containsExactly("PRIVEE", "CNSS")

        // Ruling R8: FHIR Money is serialised as decimal TND with 3 decimals.
        assertThat(FhirJson.encode(response)).contains("\"value\":450.000").contains("\"currency\":\"TND\"")
    }

    @Test
    fun `closed rights are a complete response that is not in force`() {
        val closed = CoverageResult(
            patient = Fixtures.both(Fixtures.SALMA),
            status = CoverageStatus.CLOSED,
            closureReason = ClosureReason.INSUFFICIENT_CONTRIBUTIONS,
            checkedAt = Fixtures.NOW,
            cnamErrorCode = CnamErrorCode.DROITS_FERMES,
        )

        val response = codec.toCanonical(closed).resource as CoverageEligibilityResponse

        assertThat(response.outcome.toCode()).isEqualTo("complete")
        assertThat(response.disposition).isEqualTo("Droits fermés : COTISATIONS_INSUFFISANTES")
        assertThat(response.insuranceFirstRep.inforce).isFalse()
        assertThat(codec.fromCanonical(codec.toCanonical(closed))).isEqualTo(closed)
    }

    @Test
    fun `an unknown insured is an error outcome carrying ASSURE_INCONNU`() {
        val unknown = CoverageResult(
            patient = PatientRef(Fixtures.UNKNOWN_PATIENT),
            status = CoverageStatus.UNKNOWN,
            checkedAt = Fixtures.NOW,
            cnamErrorCode = CnamErrorCode.ASSURE_INCONNU,
        )

        val response = codec.toCanonical(unknown).resource as CoverageEligibilityResponse

        assertThat(response.outcome.toCode()).isEqualTo("error")
        assertThat(response.errorFirstRep.code.codingFirstRep.code).isEqualTo("ASSURE_INCONNU")
        assertThat(response.insurance).isEmpty()
        assertThat(codec.fromCanonical(codec.toCanonical(unknown))).isEqualTo(unknown)
    }

    @Test
    fun `the certified care sheet becomes a ClaimResponse with totals and payment`() {
        val signed = Fixtures.careSheet.copy(signedDocument = "<signed/>", signatureVerified = true)

        val response = codec.toCanonical(signed).resource as ClaimResponse

        assertThat(response.identifierFirstRep.value).isEqualTo("BS-2026-000101")
        assertThat(response.outcome.toCode()).isEqualTo("complete")
        assertThat(response.total.map { it.category.codingFirstRep.code to it.amount.value })
            .containsExactly("submitted" to BigDecimal("75.000"), "benefit" to BigDecimal("45.000"), "copay" to BigDecimal("30.000"))
        assertThat(response.payment.amount.value).isEqualTo(BigDecimal("45.000"))
        assertThat(response.item).hasSize(2)
        assertThat(codec.fromCanonical(codec.toCanonical(signed))).isEqualTo(signed)
    }

    @Test
    fun `the history is a searchset with one ExplanationOfBenefit per care sheet`() {
        val bundle = codec.toCanonical(Fixtures.history).resource as Bundle

        assertThat(bundle.type.toCode()).isEqualTo("searchset")
        assertThat(bundle.total).isEqualTo(2)
        val benefits = bundle.entry.mapNotNull { it.resource as? ExplanationOfBenefit }
        assertThat(benefits.map { it.identifierFirstRep.value }).containsExactly("BS-2026-000005", "BS-2026-000006")
        val balance = benefits[0].benefitBalanceFirstRep.financialFirstRep
        assertThat(balance.allowedMoney.value).isEqualTo(BigDecimal("900.000"))
        assertThat(balance.usedMoney.value).isEqualTo(BigDecimal("412.500"))
    }

    @Test
    fun `the patient record yields the Patient resource of the REST facade`() {
        val patient: Patient = codec.patientResource(Fixtures.record)

        assertThat(patient.idElement.idPart).isEqualTo(Fixtures.AHMED)
        assertThat(patient.identifierFirstRep.system).isEqualTo("https://nabd.tn/fhir/sid/cnam-identifiant-unique")
        assertThat(patient.identifierFirstRep.value).isEqualTo("1987654301")
        assertThat(patient.nameFirstRep.family).isEqualTo("Ben Salah")
        assertThat(patient.gender.toCode()).isEqualTo("male")
        assertThat(patient.birthDateElement.valueAsString).isEqualTo("1959-03-14")
        assertThat(patient.generalPractitionerFirstRep.reference).isEqualTo("Practitioner/0190a000-0000-7000-8001-000000000001")
    }

    @Test
    fun `a resource of the wrong type is rejected`() {
        val canonical = codec.toCanonical(Fixtures.coverageRequest)

        org.assertj.core.api.Assertions.assertThatThrownBy {
            codec.fromCanonical(tn.nabd.hub.domain.MessageType.ISSUE_CARE_SHEET_REQUEST, canonical.resource)
        }.isInstanceOf(UntranslatableMessageException::class.java)
    }

    @Test
    fun `amounts with more than three decimals cannot be millimes`() {
        org.assertj.core.api.Assertions.assertThatThrownBy {
            org.hl7.fhir.r5.model.Money().setValue(BigDecimal("1.0005")).setCurrency("TND").toMillimes()
        }.isInstanceOf(UntranslatableMessageException::class.java)
        assertThat(money(45_000).toMillimes()).isEqualTo(45_000)
    }
}
