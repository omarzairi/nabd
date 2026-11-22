package tn.nabd.hub.adapters.outbound.soap

import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import tn.nabd.hub.domain.UntranslatableMessageException

/** XML from the outside (CNAM replies, `/translate` payloads) is parsed without DTD nor external entities. */
class XmlHardeningTest {

    private val xxe = """<?xml version="1.0"?>
        <!DOCTYPE consulterDossierPatient [<!ENTITY secret SYSTEM "file:///etc/passwd">]>
        <consulterDossierPatient xmlns="http://nabd.tn/cnam/v1"><identifiantUnique>&secret;</identifiantUnique></consulterDossierPatient>"""

    private val billionLaughs = """<?xml version="1.0"?>
        <!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">]>
        <lolz>&lol2;</lolz>"""

    @Test
    fun `a DOCTYPE declaration is rejected, so external entities are never resolved`() {
        listOf(xxe, billionLaughs).forEach { document ->
            assertThatThrownBy { XmlSupport.parse(document) }
                .isInstanceOf(UntranslatableMessageException::class.java)
                .hasMessageContaining("DOCTYPE")
        }
    }

    @Test
    fun `the CNAM codec and the SOAP parser refuse such documents too`() {
        val xml = CnamXmlCodec()

        assertThatThrownBy { xml.fromXml(xxe) }.isInstanceOf(UntranslatableMessageException::class.java)
        assertThatThrownBy { SoapEnvelopeCodec(xml).parse(xxe) }.isInstanceOf(UntranslatableMessageException::class.java)
    }
}
