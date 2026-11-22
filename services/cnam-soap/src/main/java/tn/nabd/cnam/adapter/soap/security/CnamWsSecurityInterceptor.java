package tn.nabd.cnam.adapter.soap.security;

import java.util.Locale;
import javax.xml.namespace.QName;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ws.context.MessageContext;
import org.springframework.ws.soap.SoapBody;
import org.springframework.ws.soap.SoapFault;
import org.springframework.ws.soap.SoapMessage;
import org.springframework.ws.soap.security.WsSecurityValidationException;
import org.springframework.ws.soap.security.wss4j2.Wss4jSecurityInterceptor;
import org.springframework.ws.soap.soap11.Soap11Body;
import org.springframework.ws.soap.soap12.Soap12Fault;

/**
 * WSS4J interceptor whose rejections use the fault code promised by the WSDL: {@code wsse:FailedAuthentication}
 * (faultcode in SOAP 1.1, Sender subcode in SOAP 1.2), whatever check failed — the caller learns nothing about which
 * part of the header was wrong. The precise reason is logged (never a password).
 */
public class CnamWsSecurityInterceptor extends Wss4jSecurityInterceptor {

    public static final String WSSE_NAMESPACE =
            "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd";
    public static final QName FAILED_AUTHENTICATION = new QName(WSSE_NAMESPACE, "FailedAuthentication", "wsse");
    static final String MESSAGE = "Authentification WS-Security refusée : UsernameToken et Timestamp valides requis.";

    private static final Logger LOG = LoggerFactory.getLogger(CnamWsSecurityInterceptor.class);

    @Override
    protected boolean handleValidationException(WsSecurityValidationException exception, MessageContext messageContext) {
        LOG.warn("WS-Security validation failed: {}", exception.getMessage());
        SoapBody body = ((SoapMessage) messageContext.getResponse()).getSoapBody();
        if (body instanceof Soap11Body soap11) {
            soap11.addFault(FAILED_AUTHENTICATION, MESSAGE, Locale.FRENCH);
        } else {
            SoapFault fault = body.addClientOrSenderFault(MESSAGE, Locale.FRENCH);
            if (fault instanceof Soap12Fault soap12) {
                soap12.addFaultSubcode(FAILED_AUTHENTICATION);
            }
        }
        return false;
    }
}
