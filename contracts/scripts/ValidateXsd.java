import java.io.File;
import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilder;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.transform.dom.DOMSource;
import javax.xml.validation.Schema;
import javax.xml.validation.SchemaFactory;
import javax.xml.validation.Validator;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

/**
 * Validation des contrats SOAP de Nabd sans xmllint (JDK seul, lancement « java ValidateXsd.java »).
 *
 * Usage : java ValidateXsd.java &lt;cnam.xsd&gt; &lt;cnam.wsdl&gt; &lt;dossier-exemples&gt;
 *
 * 1. Compile le XSD (erreur si le schéma est invalide).
 * 2. Vérifie le WSDL : bien formé, chaque wsdl:part référence un élément global du XSD, chaque opération du
 *    portType est liée dans chaque binding, style document/literal.
 * 3. Valide chaque exemple *.xml : charge utile directe, ou enveloppe SOAP dont on valide le contenu métier
 *    (premier enfant de Body, ou enfant de Fault/detail).
 *
 * Code de sortie 0 si tout est valide, 1 sinon.
 */
public class ValidateXsd {

  private static final String XSD_NS = XMLConstants.W3C_XML_SCHEMA_NS_URI;
  private static final String WSDL_NS = "http://schemas.xmlsoap.org/wsdl/";
  private static final String SOAP11_ENV = "http://schemas.xmlsoap.org/soap/envelope/";
  private static final String SOAP12_ENV = "http://www.w3.org/2003/05/soap-envelope";

  private static int failures = 0;

  public static void main(String[] args) throws Exception {
    if (args.length != 3) {
      System.err.println("Usage: java ValidateXsd.java <xsd> <wsdl> <examples-dir>");
      System.exit(2);
    }
    System.setOut(new PrintStream(new FileOutputStream(FileDescriptor.out), true, StandardCharsets.UTF_8));
    System.setErr(new PrintStream(new FileOutputStream(FileDescriptor.err), true, StandardCharsets.UTF_8));
    File xsd = new File(args[0]);
    File wsdl = new File(args[1]);
    File examples = new File(args[2]);

    SchemaFactory factory = SchemaFactory.newInstance(XSD_NS);
    Schema schema = factory.newSchema(xsd);
    ok("XSD compilé : " + xsd.getPath());

    DocumentBuilderFactory dbf = DocumentBuilderFactory.newInstance();
    dbf.setNamespaceAware(true);
    dbf.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
    DocumentBuilder db = dbf.newDocumentBuilder();

    Set<String> globalElements = new HashSet<>();
    Document xsdDoc = db.parse(xsd);
    String tns = xsdDoc.getDocumentElement().getAttribute("targetNamespace");
    for (Element e : children(xsdDoc.getDocumentElement(), XSD_NS, "element")) {
      globalElements.add(e.getAttribute("name"));
    }

    checkWsdl(db.parse(wsdl), tns, globalElements, wsdl.getPath());

    File[] files = examples.listFiles((dir, name) -> name.endsWith(".xml"));
    if (files == null || files.length == 0) {
      fail("Aucun exemple trouvé dans " + examples.getPath());
    } else {
      Arrays.sort(files);
      for (File f : files) {
        validateExample(db, schema, f);
      }
    }

    if (failures > 0) {
      System.err.println(failures + " erreur(s).");
      System.exit(1);
    }
    System.out.println("Tous les contrats SOAP sont valides.");
  }

  private static void checkWsdl(Document doc, String tns, Set<String> globalElements, String path) {
    Element root = doc.getDocumentElement();
    if (!WSDL_NS.equals(root.getNamespaceURI()) || !"definitions".equals(root.getLocalName())) {
      fail("WSDL : la racine n'est pas wsdl:definitions");
      return;
    }
    if (!tns.equals(root.getAttribute("targetNamespace"))) {
      fail("WSDL : targetNamespace différent de celui du XSD (" + tns + ")");
    }
    int parts = 0;
    for (Element message : children(root, WSDL_NS, "message")) {
      for (Element part : children(message, WSDL_NS, "part")) {
        parts++;
        String ref = part.getAttribute("element");
        String local = ref.contains(":") ? ref.substring(ref.indexOf(':') + 1) : ref;
        String prefix = ref.contains(":") ? ref.substring(0, ref.indexOf(':')) : "";
        String ns = part.lookupNamespaceURI(prefix.isEmpty() ? null : prefix);
        if (!tns.equals(ns) || !globalElements.contains(local)) {
          fail("WSDL : la partie " + message.getAttribute("name") + "/" + part.getAttribute("name")
              + " référence un élément absent du XSD : " + ref);
        }
      }
    }
    Set<String> operations = new HashSet<>();
    for (Element portType : children(root, WSDL_NS, "portType")) {
      for (Element op : children(portType, WSDL_NS, "operation")) {
        operations.add(op.getAttribute("name"));
        if (children(op, WSDL_NS, "fault").isEmpty()) {
          fail("WSDL : l'opération " + op.getAttribute("name") + " ne déclare aucune faute");
        }
      }
    }
    List<Element> bindings = children(root, WSDL_NS, "binding");
    for (Element binding : bindings) {
      Set<String> bound = new HashSet<>();
      for (Element op : children(binding, WSDL_NS, "operation")) {
        bound.add(op.getAttribute("name"));
      }
      if (!bound.equals(operations)) {
        fail("WSDL : la liaison " + binding.getAttribute("name") + " ne couvre pas toutes les opérations");
      }
      NodeList all = binding.getElementsByTagNameNS("*", "body");
      for (int i = 0; i < all.getLength(); i++) {
        if (!"literal".equals(((Element) all.item(i)).getAttribute("use"))) {
          fail("WSDL : soap:body doit être use=\"literal\" dans " + binding.getAttribute("name"));
        }
      }
    }
    ok("WSDL vérifié : " + path + " (" + operations.size() + " opérations, " + parts + " parties, "
        + bindings.size() + " liaisons)");
  }

  private static void validateExample(DocumentBuilder db, Schema schema, File file) {
    try {
      Document doc = db.parse(file);
      Element payload = doc.getDocumentElement();
      String kind = "charge utile";
      String ns = payload.getNamespaceURI();
      if ("Envelope".equals(payload.getLocalName()) && (SOAP11_ENV.equals(ns) || SOAP12_ENV.equals(ns))) {
        Element body = firstChild(payload, ns, "Body");
        Element first = body == null ? null : firstElement(body);
        if (first != null && "Fault".equals(first.getLocalName()) && ns.equals(first.getNamespaceURI())) {
          Element detail = null;
          for (Element c : elements(first)) {
            if ("detail".equals(c.getLocalName()) || "Detail".equals(c.getLocalName())) {
              detail = c;
            }
          }
          first = detail == null ? null : firstElement(detail);
          kind = "faute SOAP";
        } else {
          kind = "enveloppe SOAP";
        }
        if (first == null) {
          fail(file.getName() + " : aucun contenu métier dans l'enveloppe");
          return;
        }
        payload = first;
      }
      Validator validator = schema.newValidator();
      validator.validate(new DOMSource(payload));
      ok(file.getName() + " valide (" + kind + ", élément " + payload.getLocalName() + ")");
    } catch (Exception e) {
      fail(file.getName() + " : " + e.getMessage());
    }
  }

  private static List<Element> elements(Element parent) {
    List<Element> result = new ArrayList<>();
    for (Node n = parent.getFirstChild(); n != null; n = n.getNextSibling()) {
      if (n instanceof Element e) {
        result.add(e);
      }
    }
    return result;
  }

  private static List<Element> children(Element parent, String ns, String local) {
    List<Element> result = new ArrayList<>();
    for (Element e : elements(parent)) {
      if (ns.equals(e.getNamespaceURI()) && local.equals(e.getLocalName())) {
        result.add(e);
      }
    }
    return result;
  }

  private static Element firstChild(Element parent, String ns, String local) {
    List<Element> list = children(parent, ns, local);
    return list.isEmpty() ? null : list.get(0);
  }

  private static Element firstElement(Element parent) {
    List<Element> list = elements(parent);
    return list.isEmpty() ? null : list.get(0);
  }

  private static void ok(String message) {
    System.out.println("OK    " + message);
  }

  private static void fail(String message) {
    failures++;
    System.err.println("ERREUR " + message);
  }
}
