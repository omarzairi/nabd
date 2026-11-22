package tn.nabd.hub.adapters.outbound.soap

import jakarta.xml.bind.JAXBContext
import jakarta.xml.bind.JAXBElement
import jakarta.xml.bind.JAXBException
import jakarta.xml.bind.Marshaller
import org.w3c.dom.Document
import org.w3c.dom.Element
import org.w3c.dom.Node
import org.xml.sax.InputSource
import org.xml.sax.SAXException
import tn.nabd.cnam.v1.CnamFault
import tn.nabd.cnam.v1.ObjectFactory
import tn.nabd.hub.domain.UntranslatableMessageException
import java.io.StringReader
import java.io.StringWriter
import javax.xml.XMLConstants
import javax.xml.parsers.DocumentBuilderFactory
import javax.xml.transform.OutputKeys
import javax.xml.transform.TransformerFactory
import javax.xml.transform.dom.DOMSource
import javax.xml.transform.stream.StreamResult
import javax.xml.validation.Schema
import javax.xml.validation.SchemaFactory

/**
 * XML binding of the CNAM vocabulary (`cnam.xsd`): JAXB marshalling and unmarshalling, always validated against
 * the schema so that the anti-corruption layer never emits nor accepts a message the contract does not allow.
 */
class CnamXmlCodec {

    private val jaxb: JAXBContext = JAXBContext.newInstance(ObjectFactory::class.java)
    private val objectFactory = ObjectFactory()

    private val schema: Schema = SchemaFactory.newInstance(XMLConstants.W3C_XML_SCHEMA_NS_URI).run {
        setProperty(XMLConstants.ACCESS_EXTERNAL_DTD, "")
        setProperty(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "")
        newSchema(
            CnamXmlCodec::class.java.getResource(SCHEMA_RESOURCE)
                ?: error("Schéma CNAM introuvable sur le classpath : $SCHEMA_RESOURCE"),
        )
    }

    /** Marshals a JAXB root (or a [CnamFault]) into a new DOM document. */
    fun toDocument(root: Any): Document {
        val document = newDocument()
        marshal(root, document)
        return document
    }

    /** Marshals a JAXB root as the last child of [parent]. */
    fun marshal(root: Any, parent: Node) {
        try {
            jaxb.createMarshaller().apply {
                setProperty(Marshaller.JAXB_FRAGMENT, true)
                schema = this@CnamXmlCodec.schema
            }.marshal(if (root is CnamFault) objectFactory.createCnamFault(root) else root, parent)
        } catch (e: JAXBException) {
            throw UntranslatableMessageException("Message non conforme au schéma cnam.xsd : ${describe(e)}", e)
        }
    }

    /** Marshals a JAXB root into a compact XML string without XML declaration. */
    fun toXml(root: Any): String = XmlSupport.serialize(toDocument(root).documentElement)

    fun fromXml(xml: String): Any = fromNode(XmlSupport.parse(xml).documentElement)

    /** Unmarshals (with schema validation) an element of `cnam.xsd`; a `cnamFault` is returned as [CnamFault]. */
    fun fromNode(node: Node): Any = try {
        val unmarshalled = jaxb.createUnmarshaller().apply { schema = this@CnamXmlCodec.schema }.unmarshal(node)
        if (unmarshalled is JAXBElement<*>) unmarshalled.value else unmarshalled
    } catch (e: JAXBException) {
        throw UntranslatableMessageException("Le message XML n'est pas valide pour le schéma cnam.xsd : ${describe(e)}", e)
    }

    private fun describe(e: JAXBException): String =
        generateSequence<Throwable>(e) { it.cause }.mapNotNull { it.message }.lastOrNull() ?: e.toString()

    private fun newDocument(): Document = XmlSupport.documentBuilderFactory.newDocumentBuilder().newDocument()

    companion object {
        const val SCHEMA_RESOURCE = "/contracts/cnam.xsd"
        const val NAMESPACE = "http://nabd.tn/cnam/v1"
    }
}

/** Hardened XML parsing and serialisation helpers (no DTD, no external entity). */
object XmlSupport {

    val documentBuilderFactory: DocumentBuilderFactory = DocumentBuilderFactory.newInstance().apply {
        isNamespaceAware = true
        setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true)
        setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
        isXIncludeAware = false
        isExpandEntityReferences = false
    }

    private val transformerFactory: TransformerFactory = TransformerFactory.newInstance().apply {
        setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "")
        setAttribute(XMLConstants.ACCESS_EXTERNAL_STYLESHEET, "")
    }

    fun parse(xml: String): Document = try {
        documentBuilderFactory.newDocumentBuilder().apply { setErrorHandler(null) }.parse(InputSource(StringReader(xml)))
    } catch (e: SAXException) {
        throw UntranslatableMessageException("Document XML mal formé : ${e.message}", e)
    }

    fun serialize(element: Element): String {
        // The factory lookup is costly (service loading): it is created once; it is not thread-safe, hence the lock.
        val transformer = synchronized(transformerFactory) { transformerFactory.newTransformer() }
            .apply { setOutputProperty(OutputKeys.OMIT_XML_DECLARATION, "yes") }
        return StringWriter().also { transformer.transform(DOMSource(element), StreamResult(it)) }.toString()
    }

    fun childElements(parent: Node): List<Element> {
        val children = parent.childNodes
        return (0 until children.length).mapNotNull { children.item(it) as? Element }
    }
}
