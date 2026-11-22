package tn.nabd.hub.adapters.outbound.seed

import ch.qos.logback.classic.Level
import ch.qos.logback.classic.Logger
import ch.qos.logback.classic.spi.LoggingEvent
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import org.slf4j.LoggerFactory
import tn.nabd.hub.Fixtures
import tn.nabd.hub.application.CnamIdentityEnricher
import tn.nabd.hub.config.NabdJsonLogFormatter
import tn.nabd.hub.domain.CarePathway
import tn.nabd.hub.domain.CareSheetRequest
import tn.nabd.hub.domain.PatientNotFoundException
import tn.nabd.hub.domain.PatientRef
import tn.nabd.hub.domain.PaymentMode

/** Reference data and the Content Enricher that uses it; plus the JSON log line format. */
class SeedPatientDirectoryTest {

    private val directory = SeedPatientDirectory.load(Fixtures.contractsDir.resolve("seed/seed-data.yaml").toString())

    @Test
    fun `the directory is loaded from the shared seed data`() {
        assertThat(directory.size).isEqualTo(6)
        val fatma = directory.findByPatientId(Fixtures.FATMA)!!
        assertThat(fatma.cnamIdentifier).isEqualTo("1987654302")
        assertThat(fatma.pathway).isEqualTo(CarePathway.PRIVATE)
        assertThat(fatma.fund).isEqualTo("CNSS")
        assertThat(fatma.cardNumber).isEqualTo("CS-1987654302")
        assertThat(fatma.cardColor).isEqualTo("JAUNE")
        assertThat(fatma.attendingPractitionerId).isEqualTo("0190a000-0000-7000-8001-000000000002")
        assertThat(directory.findByCnamIdentifier("1987654306")!!.patientId).isEqualTo(Fixtures.SALMA)
        assertThat(directory.findByCnamIdentifier("0000000000")).isNull()
        assertThat(directory.findByPatientId(Fixtures.UNKNOWN_PATIENT)).isNull()
    }

    @Test
    fun `a missing seed file is a startup error`() {
        assertThatThrownBy { SeedPatientDirectory.load("does/not/exist.yaml") }.isInstanceOf(IllegalStateException::class.java)
    }

    @Test
    fun `the enricher completes the patient identity in both directions`() {
        val enricher = CnamIdentityEnricher(directory)

        val fromModern = enricher.enrich(Fixtures.coverageRequest.copy(patient = PatientRef(patientId = Fixtures.FATMA)))
        val fromLegacy = enricher.enrich(Fixtures.coverageRequest.copy(patient = PatientRef(cnamIdentifier = "1987654302")))

        assertThat(fromModern.patient).isEqualTo(PatientRef(Fixtures.FATMA, "1987654302"))
        assertThat(fromLegacy.patient).isEqualTo(PatientRef(Fixtures.FATMA, "1987654302"))
    }

    @Test
    fun `the enricher deduces the payment mode from the care pathway`() {
        val enricher = CnamIdentityEnricher(directory)
        fun mode(patientId: String) =
            (enricher.enrich(Fixtures.careSheetRequest.copy(patient = PatientRef(patientId), paymentMode = null)) as CareSheetRequest).paymentMode

        assertThat(mode(Fixtures.LEILA)).isEqualTo(PaymentMode.REIMBURSEMENT) // filière REMBOURSEMENT
        assertThat(mode(Fixtures.FATMA)).isEqualTo(PaymentMode.THIRD_PARTY) // filière PRIVEE
        assertThat(mode(Fixtures.AHMED)).isEqualTo(PaymentMode.THIRD_PARTY) // filière PUBLIQUE
    }

    @Test
    fun `an unknown patient cannot be enriched`() {
        assertThatThrownBy { CnamIdentityEnricher(directory).enrich(Fixtures.historyRequest.copy(patient = PatientRef(Fixtures.UNKNOWN_PATIENT))) }
            .isInstanceOf(PatientNotFoundException::class.java)
    }

    @Test
    fun `log lines are JSON with the platform fields`() {
        val logger = LoggerFactory.getLogger("tn.nabd.hub.Test") as Logger
        val event = LoggingEvent("fqcn", logger, Level.WARN, "Disjoncteur \"{}\" ouvert\nligne 2", null, arrayOf("cnam-soap"))
        event.setMDCPropertyMap(
            mapOf("correlation_id" to "corr-1", "traceparent" to "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"),
        )

        val line = NabdJsonLogFormatter().format(event)

        val json = com.google.gson.JsonParser.parseString(line).asJsonObject
        assertThat(json.keySet()).contains("timestamp", "level", "service", "trace_id", "span_id", "correlation_id", "message")
        assertThat(json["level"].asString).isEqualTo("WARN")
        assertThat(json["service"].asString).isEqualTo("integration-hub")
        assertThat(json["trace_id"].asString).isEqualTo("4bf92f3577b34da6a3ce929d0e0e4736")
        assertThat(json["span_id"].asString).isEqualTo("00f067aa0ba902b7")
        assertThat(json["correlation_id"].asString).isEqualTo("corr-1")
        assertThat(json["message"].asString).isEqualTo("Disjoncteur \"cnam-soap\" ouvert\nligne 2")
        assertThat(line).endsWith("}\n")
    }
}
