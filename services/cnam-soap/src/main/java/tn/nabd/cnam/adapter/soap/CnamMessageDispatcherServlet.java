package tn.nabd.cnam.adapter.soap;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.InputStream;
import java.util.Map;
import org.springframework.core.io.Resource;
import org.springframework.util.StringUtils;
import org.springframework.ws.transport.http.MessageDispatcherServlet;

/**
 * Message dispatcher that serves the contract documents byte for byte: {@code GET /ws/cnam.wsdl} and
 * {@code GET /ws/cnam.xsd} (imported by the WSDL as {@code schemaLocation="cnam.xsd"}) stream the files copied from
 * {@code contracts/wsdl/} at build time, so the published documentation is exactly the contract — comments included,
 * which the generic WSDL handler would re-serialise.
 */
final class CnamMessageDispatcherServlet extends MessageDispatcherServlet {

    private final Map<String, Resource> documents;

    CnamMessageDispatcherServlet(Map<String, Resource> documents) {
        this.documents = Map.copyOf(documents);
    }

    @Override
    protected void doService(HttpServletRequest request, HttpServletResponse response) throws Exception {
        if ("GET".equals(request.getMethod())) {
            Resource document = documents.get(StringUtils.getFilename(request.getRequestURI()));
            if (document != null) {
                response.setContentType("text/xml;charset=UTF-8");
                response.setHeader("Cache-Control", "no-cache");
                try (InputStream in = document.getInputStream()) {
                    in.transferTo(response.getOutputStream());
                }
                return;
            }
        }
        super.doService(request, response);
    }
}
