package tn.nabd.cnam.adapter.soap;

import jakarta.xml.soap.MessageFactory;
import jakarta.xml.soap.SOAPConstants;
import jakarta.xml.soap.SOAPException;
import java.time.Clock;
import java.nio.file.Path;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.web.servlet.ServletRegistrationBean;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.io.ClassPathResource;
import org.springframework.ws.config.annotation.EnableWs;
import org.springframework.ws.config.annotation.WsConfigurer;
import org.springframework.ws.server.EndpointInterceptor;
import org.springframework.ws.soap.saaj.SaajSoapMessageFactory;
import org.springframework.ws.soap.server.endpoint.interceptor.PayloadValidatingInterceptor;
import org.springframework.ws.wsdl.wsdl11.SimpleWsdl11Definition;
import org.springframework.xml.xsd.SimpleXsdSchema;
import org.springframework.xml.xsd.XsdSchema;
import tn.nabd.cnam.adapter.soap.security.CnamWsSecurityInterceptor;
import tn.nabd.cnam.adapter.soap.signature.CleDeSignature;
import tn.nabd.cnam.adapter.soap.signature.CleDeSignatureFactory;
import tn.nabd.cnam.adapter.soap.signature.SignatureXml;

/**
 * SOAP transport: SOAP 1.1 on {@code /ws/cnam}, SOAP 1.2 on {@code /ws/cnam/soap12} (one dispatcher servlet per
 * protocol, sharing the endpoints), the contract WSDL served verbatim on {@code /ws/cnam.wsdl} and its schema on
 * {@code /ws/cnam.xsd}. Interceptor chain: WS-Security first (unauthenticated callers learn nothing), then XSD
 * validation of requests and responses.
 */
@EnableWs
@Configuration(proxyBeanMethods = false)
public class WebServiceConfig implements WsConfigurer {

    static final String SOAP11_FACTORY = "messageFactory";
    static final String SOAP12_FACTORY = "soap12MessageFactory";

    private static final Logger LOG = LoggerFactory.getLogger(WebServiceConfig.class);
    private static final ClassPathResource WSDL = new ClassPathResource("wsdl/cnam.wsdl");
    private static final ClassPathResource XSD = new ClassPathResource("wsdl/cnam.xsd");

    private final CnamWsSecurityInterceptor securite;

    public WebServiceConfig(CnamWsSecurityInterceptor securite) {
        this.securite = securite;
    }

    @Override
    public void addInterceptors(List<EndpointInterceptor> interceptors) {
        interceptors.add(securite);
        interceptors.add(validationContrat());
    }

    private static PayloadValidatingInterceptor validationContrat() {
        PayloadValidatingInterceptor validation = new PayloadValidatingInterceptor();
        validation.setXsdSchema(schemaSeul());
        validation.setValidateRequest(true);
        validation.setValidateResponse(true);
        try {
            validation.afterPropertiesSet();
        } catch (Exception e) {
            throw new IllegalStateException("Cannot load the contract schema wsdl/cnam.xsd", e);
        }
        return validation;
    }

    private static SimpleXsdSchema schemaSeul() {
        SimpleXsdSchema schema = new SimpleXsdSchema(XSD);
        try {
            schema.afterPropertiesSet();
        } catch (Exception e) {
            throw new IllegalStateException("Cannot load the contract schema wsdl/cnam.xsd", e);
        }
        return schema;
    }

    @Bean(name = SOAP11_FACTORY)
    SaajSoapMessageFactory messageFactory() throws SOAPException {
        return new SaajSoapMessageFactory(MessageFactory.newInstance(SOAPConstants.SOAP_1_1_PROTOCOL));
    }

    @Bean(name = SOAP12_FACTORY)
    SaajSoapMessageFactory soap12MessageFactory() throws SOAPException {
        return new SaajSoapMessageFactory(MessageFactory.newInstance(SOAPConstants.SOAP_1_2_PROTOCOL));
    }

    /** The contract WSDL, served as is (no address rewriting) so the documentation is exactly the contract. */
    @Bean(name = "cnam")
    SimpleWsdl11Definition cnam() {
        return new SimpleWsdl11Definition(WSDL);
    }

    @Bean
    XsdSchema cnamSchema() {
        return schemaSeul();
    }

    @Bean
    ServletRegistrationBean<CnamMessageDispatcherServlet> soap11DispatcherServlet(ApplicationContext context,
                                                                                    XsdSchema cnamSchema) {
        return dispatcher(context, cnamSchema, SOAP11_FACTORY, "cnamSoap11", "/ws/*");
    }

    @Bean
    ServletRegistrationBean<CnamMessageDispatcherServlet> soap12DispatcherServlet(ApplicationContext context,
                                                                                    XsdSchema cnamSchema) {
        return dispatcher(context, cnamSchema, SOAP12_FACTORY, "cnamSoap12", "/ws/cnam/soap12", "/ws/cnam/soap12/*");
    }

    private static ServletRegistrationBean<CnamMessageDispatcherServlet> dispatcher(
            ApplicationContext context, XsdSchema schema, String fabrique, String nom, String... chemins) {
        CnamMessageDispatcherServlet servlet = new CnamMessageDispatcherServlet(schema);
        servlet.setApplicationContext(context);
        servlet.setMessageFactoryBeanName(fabrique);
        servlet.setTransformWsdlLocations(false);
        servlet.setTransformSchemaLocations(false);
        ServletRegistrationBean<CnamMessageDispatcherServlet> registration = new ServletRegistrationBean<>(servlet, chemins);
        registration.setName(nom);
        registration.setLoadOnStartup(1);
        return registration;
    }

    /** Signing key of the certified care sheets: configured PKCS#12 keystore, or an in-memory demo key. */
    @Bean
    CleDeSignature cleDeSignature(@Value("${cnam.signing.keystore:}") String keystore,
                                  @Value("${cnam.signing.keystore-password:}") String motDePasse,
                                  @Value("${cnam.signing.key-alias:cnam-nabd-demo}") String alias, Clock clock) {
        if (keystore == null || keystore.isBlank()) {
            LOG.warn("CNAM_SIGNING_KEYSTORE not set: care sheets are signed with an ephemeral demo key generated at"
                    + " start-up (the certificate travels in ds:KeyInfo)");
            return CleDeSignatureFactory.demonstration(alias, clock);
        }
        CleDeSignature cle = CleDeSignatureFactory.depuisKeystore(Path.of(keystore), motDePasse.toCharArray(), alias);
        LOG.info("Care sheets are signed with {}", cle);
        return cle;
    }

    @Bean
    SignatureXml signatureXml(CleDeSignature cleDeSignature) {
        return new SignatureXml(cleDeSignature);
    }
}
