package tn.nabd.hub.adapters.outbound.soap

import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.MethodSource
import org.junit.jupiter.params.provider.ValueSource
import tn.nabd.cnam.v1.CnamFault
import tn.nabd.hub.Fixtures
import tn.nabd.hub.domain.BillingStatus
import tn.nabd.hub.domain.BusinessMessage
import tn.nabd.hub.domain.CareSheet
import tn.nabd.hub.domain.CertifiedHistory
import tn.nabd.hub.domain.Comparison
import tn.nabd.hub.domain.CoverageCheckRequest
import tn.nabd.hub.domain.CoverageResult
import tn.nabd.hub.domain.PatientRecord
import tn.nabd.hub.domain.PatientRef
import tn.nabd.hub.domain.UntranslatableMessageException

/** Anti-Corruption Layer: the CNAM vocabulary (`cnam.xsd`) ↔ business messages, on the contract examples. */
class CnamJaxbTranslatorTest {

    private val xml = CnamXmlCodec()

    companion object {
        @JvmStatic
        fun messages(): List<BusinessMessage> = Fixtures.allMessages
    }

    private fun example(name: String): BusinessMessage = CnamJaxbTranslator.fromJaxb(xml.fromXml(Fixtures.wsdlExample(name)))

    @Test
    fun `verifierDroitsCNAM response example is Fatma's open coverage`() {
        val coverage = example("verifierDroitsCNAM-response.xml")

        assertThat(coverage).isEqualTo(Fixtures.coverageFatma.copy(patient = PatientRef(cnamIdentifier = "1987654302")))
    }

    @Test
    fun `verifierDroitsCNAM request example`() {
        val request = example("verifierDroitsCNAM-request.xml") as CoverageCheckRequest

        assertThat(request).isEqualTo(Fixtures.coverageRequest.copy(patient = PatientRef(cnamIdentifier = "1987654302")))
    }

    @Test
    fun `emettreFeuilleDeSoins response example keeps amounts in millimes`() {
        val sheet = example("emettreFeuilleDeSoins-response.xml") as CareSheet

        assertThat(sheet.careSheetNumber).isEqualTo("BS-2026-000101")
        assertThat(sheet.billingStatus).isEqualTo(BillingStatus.ACCEPTED)
        assertThat(sheet.totalMillimes).isEqualTo(75_000)
        assertThat(sheet.cnamShareMillimes).isEqualTo(45_000)
        assertThat(sheet.copaymentMillimes).isEqualTo(30_000)
        assertThat(sheet.remainingAfterMillimes).isZero()
        assertThat(sheet.lines.map { it.cnamShareMillimes }).containsExactly(31_500, 13_500)
        assertThat(sheet.lines).isEqualTo(Fixtures.careSheet.lines)
    }

    @Test
    fun `the other response examples translate`() {
        val history = example("consulterHistorique-response.xml") as CertifiedHistory
        assertThat(history.patient.cnamIdentifier).isEqualTo("1987654303")
        assertThat(history.careSheets).isNotEmpty()
        assertThat(history.certification.reference).isNotBlank()

        val comparison = example("comparerPrisesEnCharge-response.xml") as Comparison
        assertThat(comparison.cnamShareDeltaMillimes).isEqualTo(comparison.a.cnamShareMillimes - comparison.b.cnamShareMillimes)

        val record = example("consulterDossierPatient-response.xml") as PatientRecord
        assertThat(record.familyName).isNotBlank()
        assertThat(record.patient.cnamIdentifier).matches("[0-9A-Z]{10}")
    }

    @ParameterizedTest
    @ValueSource(
        strings = [
            "verifierDroitsCNAM-request.xml", "verifierDroitsCNAM-response.xml", "emettreFeuilleDeSoins-request.xml",
            "consulterHistorique-response.xml", "comparerPrisesEnCharge-request.xml", "comparerPrisesEnCharge-response.xml",
            "consulterDossierPatient-request.xml", "consulterDossierPatient-response.xml",
        ],
    )
    fun `contract examples round-trip through the business model and stay schema-valid`(name: String) {
        val message = example(name)

        val regenerated = xml.toXml(CnamJaxbTranslator.toJaxb(message))

        assertThat(CnamJaxbTranslator.fromJaxb(xml.fromXml(regenerated))).isEqualTo(message)
    }

    @ParameterizedTest
    @MethodSource("messages")
    fun `every business message has a schema-valid CNAM representation`(message: BusinessMessage) {
        val regenerated = xml.toXml(CnamJaxbTranslator.toJaxb(message))

        val back = CnamJaxbTranslator.fromJaxb(xml.fromXml(regenerated))
        assertThat(back.patient.cnamIdentifier).isEqualTo(message.patient.cnamIdentifier)
        assertThat(xml.toXml(CnamJaxbTranslator.toJaxb(back))).isEqualTo(regenerated)
    }

    @Test
    fun `fault detail examples are read as CnamFault`() {
        val fault = xml.fromXml(Fixtures.wsdlExample("fault-assure-inconnu.xml")) as CnamFault

        assertThat(fault.codeErreur.value()).isEqualTo("ASSURE_INCONNU")
        assertThat(fault.identifiantUnique).isEqualTo("0000000000")
    }

    @Test
    fun `a message that violates the schema is rejected`() {
        val invalid = Fixtures.wsdlExample("verifierDroitsCNAM-request.xml").replace(Regex("<dateSoins>.*</dateSoins>"), "")

        assertThatThrownBy { xml.fromXml(invalid) }
            .isInstanceOf(UntranslatableMessageException::class.java)
            .hasMessageContaining("cnam.xsd")
    }

    @Test
    fun `coverage without known rights has no DroitsAssurance representation`() {
        val unknown = CoverageResult(
            patient = PatientRef(Fixtures.FATMA),
            status = tn.nabd.hub.domain.CoverageStatus.UNKNOWN,
            checkedAt = Fixtures.NOW,
        )

        assertThatThrownBy { CnamJaxbTranslator.toJaxb(unknown) }.isInstanceOf(UntranslatableMessageException::class.java)
    }
}
