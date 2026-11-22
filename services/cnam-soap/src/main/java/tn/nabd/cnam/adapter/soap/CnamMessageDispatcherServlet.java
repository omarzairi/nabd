package tn.nabd.cnam.adapter.soap;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.util.StringUtils;
import org.springframework.ws.transport.http.MessageDispatcherServlet;
import org.springframework.xml.xsd.XsdSchema;

/**
 * Message dispatcher that also serves the contract schema as {@code cnam.xsd}: the WSDL bean is named {@code cnam}
 * (→ {@code /ws/cnam.wsdl}) and imports {@code schemaLocation="cnam.xsd"}, a name a second bean cannot take.
 */
final class CnamMessageDispatcherServlet extends MessageDispatcherServlet {

    private final XsdSchema schema;

    CnamMessageDispatcherServlet(XsdSchema schema) {
        this.schema = schema;
    }

    @Override
    protected XsdSchema getXsdSchema(HttpServletRequest request) {
        String nom = StringUtils.stripFilenameExtension(StringUtils.getFilename(request.getRequestURI()));
        return "cnam".equals(nom) ? schema : super.getXsdSchema(request);
    }
}
