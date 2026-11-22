package tn.nabd.hub.translate

import com.google.gson.JsonParser
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.AfterAll
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.MethodSource
import tn.nabd.hub.CnamStub
import tn.nabd.hub.Fixtures
import tn.nabd.hub.TestHub
import tn.nabd.hub.adapters.inbound.grpc.CoverageProtoTranslator
import tn.nabd.hub.domain.BusinessMessage
import tn.nabd.hub.domain.CoverageResult
import tn.nabd.hub.domain.CoverageStatus
import tn.nabd.hub.domain.IntegrationPattern
import tn.nabd.hub.domain.MessageType
import tn.nabd.hub.domain.PatientNotFoundException
import tn.nabd.hub.domain.PatientRef
import tn.nabd.hub.domain.UntranslatableMessageException

/**
 * Translation lab: one message, five representations (SOAP XML ↔ XML ↔ JSON ↔ FHIR JSON ↔ Protobuf), through the
 * routes normalizer → content-enricher → message-translator. The CNAM is never called.
 */
class TranslationLabTest {

    companion object {
        private val cnam = CnamStub()
        private val hub = TestHub(cnam)

        @JvmStatic
        fun messages(): List<BusinessMessage> = Fixtures.allMessages

        @JvmStatic
        @AfterAll
        fun tearDown() {
            hub.close()
            cnam.close()
        }
    }

    private fun typeOf(message: BusinessMessage): MessageType = hub.codec.toCanonical(message).type

    private fun translate(source: SourceContentType, type: MessageType, payload: String) = hub.lab.translate(TranslationJob(source, type, payload))

    private val contractJson =
        """{"patientId":"0190a000-0000-7000-8000-000000000002","careDate":"2026-11-17","providerCode":"CNV-ETB-0001","prestationType":"CONSULTATION","beneficiaryRole":"INSURED"}"""

    @Test
    fun `the OpenAPI example - a coverage check given in JSON - is rendered in the five representations`() {
        val result = translate(SourceContentType.JSON, MessageType.CHECK_COVERAGE_REQUEST, contractJson)

        assertThat(result.messageType).isEqualTo(MessageType.CHECK_COVERAGE_REQUEST)
        // Business JSON: platform identifier, English vocabulary, short enumeration names.
        assertThat(JsonParser.parseString(result.json)).isEqualTo(JsonParser.parseString(contractJson))
        // SOAP / XML: CNAM unique identifier (added by the Content Enricher), French vocabulary.
        assertThat(result.xml).isEqualTo(
            """<verifierDroitsCNAM xmlns="http://nabd.tn/cnam/v1"><identifiantUnique>1987654302</identifiantUnique>""" +
                """<qualite>ASSURE_SOCIAL</qualite><rang>0</rang><dateSoins>2026-11-17</dateSoins>""" +
                """<codeConventionnel>CNV-ETB-0001</codeConventionnel><typePrestation>CONSULTATION</typePrestation></verifierDroitsCNAM>""",
        )
        assertThat(result.soapXml).isEqualTo(
            """<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body>${result.xml}</soapenv:Body></soapenv:Envelope>""",
        )
        // Protobuf: exactly the binary message of the contract example, and its canonical ProtoJSON.
        assertThat(result.protobuf.messageName).isEqualTo("nabd.coverage.v1.CheckCoverageRequest")
        assertThat(result.protobuf.base64)
            .isEqualTo("CiQwMTkwYTAwMC0wMDAwLTcwMDAtODAwMC0wMDAwMDAwMDAwMDISCjIwMjYtMTEtMTcaDENOVi1FVEItMDAwMSABKAE=")
        val protoJson = JsonParser.parseString(result.protobuf.json).asJsonObject
        assertThat(protoJson["prestationType"].asString).isEqualTo("PRESTATION_TYPE_CONSULTATION")
        assertThat(protoJson["beneficiaryRole"].asString).isEqualTo("BENEFICIARY_ROLE_INSURED")
        // Canonical model: FHIR R5 CoverageEligibilityRequest.
        val fhir = JsonParser.parseString(result.fhirJson).asJsonObject
        assertThat(fhir["resourceType"].asString).isEqualTo("CoverageEligibilityRequest")
        assertThat(fhir["patient"].asJsonObject["reference"].asString).isEqualTo("Patient/0190a000-0000-7000-8000-000000000002")
        assertThat(fhir["servicedDate"].asString).isEqualTo("2026-11-17")
        assertThat(fhir["provider"].asJsonObject["identifier"].asJsonObject["value"].asString).isEqualTo("CNV-ETB-0001")
        assertThat(fhir["item"].asJsonArray[0].asJsonObject["category"].asJsonObject["coding"].asJsonArray[0].asJsonObject["code"].asString)
            .isEqualTo("CONSULTATION")
    }

    @Test
    fun `the applied patterns are listed in execution order`() {
        val result = translate(SourceContentType.JSON, MessageType.CHECK_COVERAGE_REQUEST, contractJson)

        assertThat(result.patterns.map { it.name }).containsExactly(
            IntegrationPattern.NORMALIZER,
            IntegrationPattern.CONTENT_BASED_ROUTER,
            IntegrationPattern.CANONICAL_DATA_MODEL,
            IntegrationPattern.CONTENT_ENRICHER,
            IntegrationPattern.MESSAGE_TRANSLATOR,
            IntegrationPattern.ANTI_CORRUPTION_LAYER,
        )
        assertThat(result.patterns.first().description).contains("JSON")
        assertThat(result.patterns).allSatisfy { assertThat(it.description).isNotBlank() }
    }

    @ParameterizedTest
    @MethodSource("messages")
    fun `a message round-trips through every representation without losing a mapped field`(message: BusinessMessage) {
        val type = typeOf(message)
        val reference = translate(SourceContentType.FHIR_JSON, type, tn.nabd.hub.fhir.FhirJson.encode(hub.codec.toCanonical(message).resource))

        val sources = mapOf(
            SourceContentType.SOAP_XML to reference.soapXml,
            SourceContentType.XML to reference.xml,
            SourceContentType.JSON to reference.json,
            SourceContentType.FHIR_JSON to reference.fhirJson,
            SourceContentType.PROTOBUF to reference.protobuf.base64,
        )
        sources.forEach { (source, payload) ->
            val result = translate(source, type, payload)
            // Mapped fields = the fields of the coverage API (Protobuf): identical whatever the source format.
            assertThat(result.protobuf.base64).`as`("protobuf from $source").isEqualTo(reference.protobuf.base64)
            assertThat(result.json).`as`("json from $source").isEqualTo(reference.json)
            assertThat(result.source).isEqualTo(source)
        }
        // The legacy and canonical representations carry every field: they are stable across each other.
        listOf(SourceContentType.SOAP_XML, SourceContentType.XML, SourceContentType.FHIR_JSON).forEach { source ->
            val result = translate(source, type, sources.getValue(source))
            assertThat(result.xml).`as`("xml from $source").isEqualTo(reference.xml)
            assertThat(result.soapXml).`as`("soapXml from $source").isEqualTo(reference.soapXml)
            assertThat(comparable(result.fhirJson)).`as`("fhirJson from $source").isEqualTo(comparable(reference.fhirJson))
        }
        // And the Protobuf message really is the business message.
        assertThat(reference.protobuf.base64)
            .isEqualTo(java.util.Base64.getEncoder().encodeToString(CoverageProtoTranslator.toProto(message).toByteArray()))
    }

    /** FHIR JSON without the technical timestamp `created` of request resources (set from the clock). */
    private fun comparable(fhirJson: String) = JsonParser.parseString(fhirJson)

    @Test
    fun `the contract SOAP example with its WS-Security header is accepted as source`() {
        val result = translate(
            SourceContentType.SOAP_XML, MessageType.GET_CERTIFIED_HISTORY_REQUEST, Fixtures.wsdlExample("consulterHistorique-request.soap11.xml"),
        )

        assertThat(JsonParser.parseString(result.json)).isEqualTo(
            JsonParser.parseString("""{"patientId":"${Fixtures.MOHAMED}","fromDate":"2026-01-01","toDate":"2026-11-17"}"""),
        )
        assertThat(JsonParser.parseString(result.fhirJson).asJsonObject["resourceType"].asString).isEqualTo("Parameters")
    }

    @Test
    fun `amounts are integer millimes everywhere except FHIR Money in decimal TND`() {
        val result = translate(SourceContentType.XML, MessageType.CHECK_COVERAGE_RESPONSE, Fixtures.wsdlExample("verifierDroitsCNAM-response.xml"))

        assertThat(result.json).contains("\"ceilingMillimes\":450000").contains("\"remainingMillimes\":270000")
        assertThat(result.protobuf.json).contains("\"ceilingMillimes\":\"450000\"")
        assertThat(result.xml).contains("<plafondAnnuel>450000</plafondAnnuel>")
        assertThat(result.fhirJson).contains("\"allowedMoney\":{\"value\":450.000,\"currency\":\"TND\"}")
    }

    @Test
    fun `a signed care sheet keeps its certified XML document verbatim`() {
        val result = translate(
            SourceContentType.XML, MessageType.ISSUE_CARE_SHEET_RESPONSE, Fixtures.wsdlExample("emettreFeuilleDeSoins-response.xml"),
        )

        assertThat(result.xml).contains("<ds:SignatureValue>RVhFTVBMRS1TSUdOQVRVUkUtSUxMVVNUUkFUSVZF</ds:SignatureValue>")
        val roundTrip = translate(SourceContentType.PROTOBUF, MessageType.ISSUE_CARE_SHEET_RESPONSE, result.protobuf.base64)
        assertThat(roundTrip.xml).isEqualTo(result.xml)
        assertThat(JsonParser.parseString(result.json).asJsonObject["careSheet"].asJsonObject["totalMillimes"].asLong).isEqualTo(75_000)
    }

    @Test
    fun `a coverage without known rights is a fault on the CNAM side and a status everywhere else`() {
        val unknown = CoverageResult(patient = PatientRef(Fixtures.FATMA), status = CoverageStatus.UNKNOWN, checkedAt = Fixtures.NOW)
        val json = BusinessJson.toBusinessJson(CoverageProtoTranslator.toProto(unknown))

        val result = translate(SourceContentType.JSON, MessageType.CHECK_COVERAGE_RESPONSE, json)

        assertThat(result.xml).contains("<codeErreur>ASSURE_INCONNU</codeErreur>")
        assertThat(result.soapXml).contains("<soapenv:Fault>")
        assertThat(result.json).contains("\"status\":\"UNKNOWN\"")
        assertThat(result.fhirJson).contains("\"outcome\":\"error\"")
        // And back: the SOAP fault is read as the UNKNOWN status (ruling R11), not as an error.
        val back = translate(SourceContentType.SOAP_XML, MessageType.CHECK_COVERAGE_RESPONSE, result.soapXml)
        assertThat(back.json).contains("\"status\":\"UNKNOWN\"")
    }

    @Test
    fun `a payload that does not match the announced message type is not translatable`() {
        assertThatThrownBy {
            translate(SourceContentType.XML, MessageType.ISSUE_CARE_SHEET_REQUEST, Fixtures.wsdlExample("verifierDroitsCNAM-request.xml"))
        }.isInstanceOf(UntranslatableMessageException::class.java).hasMessageContaining("messageType")
        assertThatThrownBy { translate(SourceContentType.JSON, MessageType.CHECK_COVERAGE_REQUEST, """{"unknownField":1}""") }
            .isInstanceOf(UntranslatableMessageException::class.java)
        assertThatThrownBy { translate(SourceContentType.PROTOBUF, MessageType.CHECK_COVERAGE_REQUEST, "not base64 !") }
            .isInstanceOf(UntranslatableMessageException::class.java)
        assertThatThrownBy { translate(SourceContentType.FHIR_JSON, MessageType.CHECK_COVERAGE_REQUEST, """{"resourceType":"Patient"}""") }
            .isInstanceOf(UntranslatableMessageException::class.java)
    }

    @Test
    fun `an XML message that violates the CNAM schema is not translatable`() {
        val invalid = Fixtures.wsdlExample("verifierDroitsCNAM-request.xml").replace(Regex("<dateSoins>.*</dateSoins>"), "")

        assertThatThrownBy { translate(SourceContentType.XML, MessageType.CHECK_COVERAGE_REQUEST, invalid) }
            .isInstanceOf(UntranslatableMessageException::class.java)
            .hasMessageContaining("cnam.xsd")
    }

    @Test
    fun `a patient the directory does not know cannot be translated across identifiers`() {
        val json = contractJson.replace("000000000002", "0000000000ff")

        assertThatThrownBy { translate(SourceContentType.JSON, MessageType.CHECK_COVERAGE_REQUEST, json) }
            .isInstanceOf(PatientNotFoundException::class.java)
    }

    @Test
    fun `the lab never calls the CNAM`() {
        translate(SourceContentType.JSON, MessageType.CHECK_COVERAGE_REQUEST, contractJson)

        assertThat(cnam.requests).isEmpty()
    }
}
