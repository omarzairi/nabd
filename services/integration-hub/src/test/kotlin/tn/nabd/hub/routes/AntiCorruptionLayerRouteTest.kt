package tn.nabd.hub.routes

import mockwebserver3.MockResponse
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.awaitility.Awaitility.await
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Test
import tn.nabd.hub.CnamStub
import tn.nabd.hub.Fixtures
import tn.nabd.hub.TestHub
import tn.nabd.hub.adapters.outbound.soap.CnamResilienceSettings
import tn.nabd.hub.adapters.outbound.soap.WsSecurityHeaderWriter
import tn.nabd.hub.adapters.outbound.soap.XmlSupport
import tn.nabd.hub.domain.AnnualCeiling
import tn.nabd.hub.domain.ApciDecision
import tn.nabd.hub.domain.ApciStatus
import tn.nabd.hub.domain.BillingStatus
import tn.nabd.hub.domain.CarePathway
import tn.nabd.hub.domain.CareSheet
import tn.nabd.hub.domain.ClosureReason
import tn.nabd.hub.domain.CnamBusinessFault
import tn.nabd.hub.domain.CnamErrorCode
import tn.nabd.hub.domain.CnamProtocolException
import tn.nabd.hub.domain.CnamTimeoutException
import tn.nabd.hub.domain.CnamUnavailableException
import tn.nabd.hub.domain.CoverageResult
import tn.nabd.hub.domain.CoverageStatus
import tn.nabd.hub.domain.PatientNotFoundException
import tn.nabd.hub.domain.PatientRef
import tn.nabd.hub.domain.PrestationType
import java.time.Duration
import java.time.LocalDate
import java.util.Base64

/**
 * The anti-corruption layer end to end against a SOAP stub replaying the contract examples:
 * Content Enricher → Message Translator → Circuit Breaker → Message Translator → Content Enricher.
 */
class AntiCorruptionLayerRouteTest {

    private val cnam = CnamStub()
    private var hub = TestHub(cnam)

    @AfterEach
    fun tearDown() {
        hub.close()
        cnam.close()
    }

    private fun hubWith(requestTimeout: Duration = Duration.ofSeconds(5), resilience: CnamResilienceSettings) {
        hub.close()
        hub = TestHub(cnam, requestTimeout, resilience)
    }

    // --- Nominal translation -----------------------------------------------------------------------------------------

    @Test
    fun `CheckCoverage of Fatma is COVERED with rate and remaining ceiling`() {
        cnam.enqueue(cnam.ok(Fixtures.wsdlExample("verifierDroitsCNAM-response.xml")))

        val coverage = hub.mediator.checkCoverage(Fixtures.coverageRequest.copy(patient = PatientRef(Fixtures.FATMA)))

        assertThat(coverage).isEqualTo(Fixtures.coverageFatma)
        assertThat(coverage.status).isEqualTo(CoverageStatus.COVERED)
        assertThat(coverage.applicableRatePercent).isEqualTo(70)
        assertThat(coverage.ceiling).isEqualTo(AnnualCeiling(450_000, 180_000))
        assertThat(coverage.ceiling!!.remainingMillimes).isEqualTo(270_000)
    }

    @Test
    fun `CheckCoverage of Ahmed is COVERED at 100 percent outside ceiling on the public pathway`() {
        val ahmed = CoverageResult(
            patient = PatientRef(cnamIdentifier = "1987654301"),
            status = CoverageStatus.COVERED,
            pathway = CarePathway.PUBLIC,
            cardValidUntil = LocalDate.parse("2026-12-31"),
            fiscalYear = 2026,
            activeApci = listOf(
                ApciDecision("APCI-2025-0001", 7, "Insuffisance cardiaque", "I50.9", LocalDate.parse("2025-03-01"), 36, ApciStatus.GRANTED, "CNV-MED-0001"),
            ),
            prestationType = PrestationType.CONSULTATION,
            applicableRatePercent = 70,
            outsideCeiling = true,
            checkedAt = Fixtures.NOW,
            fund = "CNRPS",
            cardNumber = "CS-1987654301",
            cardColor = "BLEUE",
        )
        cnam.enqueue(cnam.okFor(ahmed))

        val coverage = hub.mediator.checkCoverage(Fixtures.coverageRequest.copy(patient = PatientRef(Fixtures.AHMED)))

        assertThat(coverage.status).isEqualTo(CoverageStatus.COVERED)
        assertThat(coverage.patient).isEqualTo(Fixtures.both(Fixtures.AHMED))
        assertThat(coverage.pathway).isEqualTo(CarePathway.PUBLIC)
        assertThat(coverage.applicableRatePercent).isEqualTo(70)
        assertThat(coverage.ceiling).isNull()
        assertThat(coverage.activeApci.single().apciCode).isEqualTo(7)
    }

    @Test
    fun `the request is a SOAP 1_1 call in the CNAM vocabulary, enriched with the CNAM identifier`() {
        cnam.enqueue(cnam.ok(Fixtures.wsdlExample("verifierDroitsCNAM-response.xml")))

        hub.mediator.checkCoverage(Fixtures.coverageRequest.copy(patient = PatientRef(Fixtures.FATMA)))

        val request = cnam.requests.single()
        assertThat(request.method).isEqualTo("POST")
        assertThat(request.headers["SOAPAction"]).isEqualTo("\"http://nabd.tn/cnam/v1/verifierDroitsCNAM\"")
        assertThat(request.headers["Content-Type"]).startsWith("text/xml")
        val body = XmlSupport.parse(cnam.lastBody()).documentElement
        fun text(name: String) = body.getElementsByTagNameNS("*", name).item(0).textContent
        assertThat(body.namespaceURI).isEqualTo("http://schemas.xmlsoap.org/soap/envelope/")
        assertThat(text("identifiantUnique")).isEqualTo("1987654302")
        assertThat(text("qualite")).isEqualTo("ASSURE_SOCIAL")
        assertThat(text("dateSoins")).isEqualTo("2026-11-17")
        assertThat(text("codeConventionnel")).isEqualTo("CNV-ETB-0001")
        assertThat(text("typePrestation")).isEqualTo("CONSULTATION")
    }

    @Test
    fun `the request carries a WS-Security UsernameToken with password digest and a timestamp`() {
        cnam.enqueue(cnam.ok(Fixtures.wsdlExample("verifierDroitsCNAM-response.xml")))

        hub.mediator.checkCoverage(Fixtures.coverageRequest.copy(patient = PatientRef(Fixtures.FATMA)))

        val envelope = XmlSupport.parse(cnam.lastBody()).documentElement
        fun element(name: String) = envelope.getElementsByTagNameNS("*", name).item(0) as org.w3c.dom.Element
        val security = element("Security")
        assertThat(security.namespaceURI).isEqualTo(WsSecurityHeaderWriter.WSSE)
        assertThat(security.getAttributeNS("http://schemas.xmlsoap.org/soap/envelope/", "mustUnderstand")).isEqualTo("1")
        assertThat(element("Username").textContent).isEqualTo("svc-hub")
        val password = element("Password")
        assertThat(password.getAttribute("Type")).isEqualTo(WsSecurityHeaderWriter.PASSWORD_DIGEST)
        val token = element("UsernameToken")
        val created = token.getElementsByTagNameNS(WsSecurityHeaderWriter.WSU, "Created").item(0).textContent
        val nonce = Base64.getDecoder().decode(element("Nonce").textContent)
        assertThat(password.textContent).isEqualTo(WsSecurityHeaderWriter.passwordDigest(nonce, created, "demo-password"))
        assertThat(cnam.lastBody()).doesNotContain("demo-password")
        val timestamp = element("Timestamp")
        assertThat(timestamp.getElementsByTagNameNS(WsSecurityHeaderWriter.WSU, "Created").item(0).textContent).isEqualTo("2026-11-17T09:15:00Z")
        assertThat(timestamp.getElementsByTagNameNS(WsSecurityHeaderWriter.WSU, "Expires").item(0).textContent).isEqualTo("2026-11-17T09:20:00Z")
    }

    @Test
    fun `a certified care sheet keeps the signed document, an unverifiable signature is flagged`() {
        cnam.enqueue(cnam.ok(Fixtures.wsdlExample("emettreFeuilleDeSoins-response.xml")))

        val sheet: CareSheet = hub.mediator.issueCareSheet(Fixtures.careSheetRequest.copy(patient = PatientRef(Fixtures.LEILA)))

        assertThat(sheet.careSheetNumber).isEqualTo("BS-2026-000101")
        assertThat(sheet.billingStatus).isEqualTo(BillingStatus.ACCEPTED)
        assertThat(sheet.patient).isEqualTo(Fixtures.both(Fixtures.LEILA))
        assertThat(sheet.signedDocument).contains("<ds:Signature").contains("BS-2026-000101")
        // The example signature is illustrative (fake values): the hub must not vouch for it.
        assertThat(sheet.signatureVerified).isFalse()
        val sent = cnam.lastBody()
        assertThat(sent).contains("<modePaiement>REMBOURSEMENT</modePaiement>").contains("<dateDepot>2026-11-17</dateDepot>")
            .contains("<urgence>true</urgence>")
    }

    @Test
    fun `a patient unknown to the platform never reaches the CNAM`() {
        assertThatThrownBy { hub.gateway.exchange(Fixtures.historyRequest.copy(patient = PatientRef(Fixtures.UNKNOWN_PATIENT))) }
            .isInstanceOf(PatientNotFoundException::class.java)
        assertThat(cnam.requests).isEmpty()
    }

    // --- Business faults (ruling R11) --------------------------------------------------------------------------------

    @Test
    fun `SOAP fault DROITS_FERMES maps to a CLOSED coverage, not to an error`() {
        cnam.enqueue(cnam.rawFault(Fixtures.wsdlExample("fault-droits-fermes.soap11.xml")))

        val coverage = hub.mediator.checkCoverage(Fixtures.coverageRequest.copy(patient = PatientRef(Fixtures.SALMA)))

        assertThat(coverage.status).isEqualTo(CoverageStatus.CLOSED)
        assertThat(coverage.closureReason).isEqualTo(ClosureReason.INSUFFICIENT_CONTRIBUTIONS)
        assertThat(coverage.patient.patientId).isEqualTo(Fixtures.SALMA)
    }

    @Test
    fun `SOAP fault ASSURE_INCONNU maps to an UNKNOWN coverage, not to an error`() {
        cnam.enqueue(cnam.faultWithDetail(Fixtures.wsdlExample("fault-assure-inconnu.xml")))

        val coverage = hub.mediator.checkCoverage(Fixtures.coverageRequest.copy(patient = PatientRef(Fixtures.FATMA)))

        assertThat(coverage.status).isEqualTo(CoverageStatus.UNKNOWN)
        assertThat(coverage.patient.cnamIdentifier).isNull()
    }

    @Test
    fun `SOAP fault CARTE_EXPIREE maps to CLOSED with CARD_EXPIRED`() {
        cnam.enqueue(cnam.fault(CnamErrorCode.CARTE_EXPIREE))

        val coverage = hub.mediator.checkCoverage(Fixtures.coverageRequest.copy(patient = PatientRef(Fixtures.FATMA)))

        assertThat(coverage.status).isEqualTo(CoverageStatus.CLOSED)
        assertThat(coverage.closureReason).isEqualTo(ClosureReason.CARD_EXPIRED)
    }

    @Test
    fun `business faults of the other operations surface with their CNAM code`() {
        cnam.enqueue(cnam.fault(CnamErrorCode.MEDECIN_FAMILLE_REQUIS, "Orientation par le médecin de famille requise."))

        assertThatThrownBy { hub.mediator.issueCareSheet(Fixtures.careSheetRequest.copy(emergency = false)) }
            .isInstanceOfSatisfying(CnamBusinessFault::class.java) {
                assertThat(it.code).isEqualTo(CnamErrorCode.MEDECIN_FAMILLE_REQUIS)
                assertThat(it.message).isEqualTo("Orientation par le médecin de famille requise.")
            }
    }

    @Test
    fun `business faults never open the circuit`() {
        hubWith(resilience = CnamResilienceSettings(readAttempts = 1, slidingWindowSize = 4, minimumNumberOfCalls = 2))
        cnam.fallback = cnam.fault(CnamErrorCode.DROITS_FERMES)

        repeat(6) { assertThat(hub.mediator.checkCoverage(Fixtures.coverageRequest).status).isEqualTo(CoverageStatus.CLOSED) }

        assertThat(hub.breaker.isOpen).isFalse()
        assertThat(cnam.requests).hasSize(6)
    }

    // --- Technical failures: timeout, retry, circuit breaker -----------------------------------------------------------

    @Test
    fun `a CNAM timeout is a timeout failure, then the circuit opens and calls fail fast as unavailable`() {
        hubWith(
            requestTimeout = Duration.ofMillis(200),
            resilience = CnamResilienceSettings(readAttempts = 1, slidingWindowSize = 4, minimumNumberOfCalls = 2, failureRateThreshold = 50f),
        )
        cnam.fallback = cnam.slow(Duration.ofSeconds(2))

        repeat(2) {
            assertThatThrownBy { hub.mediator.checkCoverage(Fixtures.coverageRequest) }.isInstanceOf(CnamTimeoutException::class.java)
        }
        assertThat(hub.breaker.isOpen).isTrue()

        // Fail fast: while the circuit is open the CNAM is not called at all (Salma's identifier never leaves the hub).
        assertThatThrownBy { hub.mediator.checkCoverage(Fixtures.coverageRequest.copy(patient = PatientRef(Fixtures.SALMA))) }
            .isInstanceOfSatisfying(CnamUnavailableException::class.java) { assertThat(it.circuitOpen).isTrue() }
        await().during(Duration.ofMillis(300)).atMost(Duration.ofSeconds(5)).until {
            cnam.requests.none { it.body?.utf8().orEmpty().contains("1987654306") }
        }
        assertThat(cnam.requests.size).isLessThanOrEqualTo(2)
    }

    @Test
    fun `an idempotent read is retried after a technical failure`() {
        hubWith(resilience = CnamResilienceSettings(readAttempts = 2, retryBackoff = Duration.ofMillis(10)))
        cnam.enqueue(MockResponse.Builder().code(503).body("Service Unavailable").build())
        cnam.enqueue(cnam.ok(Fixtures.wsdlExample("verifierDroitsCNAM-response.xml")))

        val coverage = hub.mediator.checkCoverage(Fixtures.coverageRequest)

        assertThat(coverage.status).isEqualTo(CoverageStatus.COVERED)
        assertThat(cnam.requests).hasSize(2)
    }

    @Test
    fun `issuing a care sheet is never retried`() {
        hubWith(resilience = CnamResilienceSettings(readAttempts = 3, retryBackoff = Duration.ofMillis(10)))
        cnam.fallback = MockResponse.Builder().code(503).body("Service Unavailable").build()

        assertThatThrownBy { hub.mediator.issueCareSheet(Fixtures.careSheetRequest) }.isInstanceOf(CnamUnavailableException::class.java)

        assertThat(cnam.requests).hasSize(1)
    }

    @Test
    fun `an unreachable CNAM is unavailable`() {
        cnam.close()

        assertThatThrownBy { hub.mediator.checkCoverage(Fixtures.coverageRequest) }
            .isInstanceOfSatisfying(CnamUnavailableException::class.java) { assertThat(it.circuitOpen).isFalse() }
    }

    // --- Dead letter channel -----------------------------------------------------------------------------------------

    @Test
    fun `a reply the layer cannot translate goes to the dead letter channel`() {
        cnam.enqueue(cnam.ok("<verifierDroitsCNAMResponse xmlns=\"http://nabd.tn/cnam/v1\"><surprise/></verifierDroitsCNAMResponse>"))

        assertThatThrownBy { hub.mediator.checkCoverage(Fixtures.coverageRequest) }.isInstanceOf(CnamProtocolException::class.java)

        await().atMost(Duration.ofSeconds(5)).untilAsserted { assertThat(hub.deadLetters.total).isEqualTo(1) }
        val letter = hub.deadLetters.latest().single()
        assertThat(letter.operation).isEqualTo("verifierDroitsCNAM")
        assertThat(letter.httpStatus).isEqualTo(200)
        assertThat(letter.payload).contains("<surprise/>")
        assertThat(letter.reason).contains("cnam.xsd")
    }

    @Test
    fun `route ids name the pattern they implement`() {
        assertThat(hub.camel.routes.map { it.routeId }).contains(
            "anti-corruption-layer.cnam-soap", "content-enricher.cnam-identity", "circuit-breaker.cnam-soap",
            "dead-letter-channel.cnam-replies", "normalizer.to-canonical-fhir", "message-translator.canonical-to-all-representations",
        )
    }
}
