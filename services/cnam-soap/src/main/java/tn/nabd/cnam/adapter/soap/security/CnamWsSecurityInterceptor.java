package tn.nabd.cnam.adapter.soap.security;

import java.util.Locale;
import java.util.Map;
import javax.xml.namespace.QName;
import javax.xml.transform.TransformerException;
import javax.xml.transform.TransformerFactory;
import org.apache.wss4j.common.WSS4JConstants;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ws.context.MessageContext;
import org.springframework.ws.server.endpoint.support.PayloadRootUtils;
import org.springframework.ws.soap.SoapBody;
import org.springframework.ws.soap.SoapFault;
import org.springframework.ws.soap.SoapMessage;
import org.springframework.ws.soap.security.WsSecurityValidationException;
import org.springframework.ws.soap.security.wss4j2.Wss4jSecurityInterceptor;
import org.springframework.ws.soap.security.wss4j2.Wss4jSecurityValidationException;
import org.springframework.ws.soap.soap11.Soap11Body;
import org.springframework.ws.soap.soap12.Soap12Fault;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;
import tn.nabd.cnam.adapter.soap.security.WsSecurityProperties.Utilisateur;

/**
 * WSS4J interceptor with the service's access policy on top of the UsernameToken + Timestamp validation:
 * <ul>
 *   <li>a user may only call its allowed operations ({@code svc-gateway}: {@code verifierDroitsCNAM}, ruling R3);</li>
 *   <li>a clear-text password (any type but PasswordDigest) must come with a {@code wsse:Nonce}, so that the nonce
 *       replay cache also protects it within the timestamp window.</li>
 * </ul>
 * Every rejection uses the fault code promised by the WSDL: {@code wsse:FailedAuthentication} (faultcode in SOAP 1.1,
 * Sender subcode in SOAP 1.2), whatever check failed; the precise reason is logged (never a password).
 */
public class CnamWsSecurityInterceptor extends Wss4jSecurityInterceptor {

    public static final String WSSE_NAMESPACE =
            "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd";
    public static final QName FAILED_AUTHENTICATION = new QName(WSSE_NAMESPACE, "FailedAuthentication", "wsse");
    static final String MESSAGE = "Authentification WS-Security refusée : UsernameToken et Timestamp valides requis.";

    private static final Logger LOG = LoggerFactory.getLogger(CnamWsSecurityInterceptor.class);

    private final Map<String, Utilisateur> utilisateurs;
    private final TransformerFactory transformers = TransformerFactory.newInstance();

    public CnamWsSecurityInterceptor(Map<String, Utilisateur> utilisateurs) {
        this.utilisateurs = Map.copyOf(utilisateurs);
    }

    @Override
    protected void validateMessage(SoapMessage message, MessageContext messageContext)
            throws WsSecurityValidationException {
        // Read before WSS4J processes (and may strip) the security header.
        Jeton jeton = Jeton.lire(message);
        super.validateMessage(message, messageContext);
        if (jeton == null) {
            throw new Wss4jSecurityValidationException(
                    "exactly one UsernameToken, inside wsse:Security, is required");
        }
        if (!WSS4JConstants.PASSWORD_DIGEST.equals(jeton.typeMotDePasse()) && !jeton.nonce()) {
            throw new Wss4jSecurityValidationException("clear-text password without wsse:Nonce for user '"
                    + jeton.utilisateur() + "'");
        }
        String operation = operation(message);
        Utilisateur utilisateur = utilisateurs.get(jeton.utilisateur());
        if (utilisateur == null || !utilisateur.autorise(operation)) {
            throw new Wss4jSecurityValidationException("user '" + jeton.utilisateur()
                    + "' is not allowed to call " + operation);
        }
    }

    private String operation(SoapMessage message) throws WsSecurityValidationException {
        try {
            QName racine = PayloadRootUtils.getPayloadRootQName(message.getPayloadSource(), transformers);
            return racine == null ? "" : racine.getLocalPart();
        } catch (TransformerException e) {
            throw new Wss4jSecurityValidationException("cannot read the payload root: " + e.getMessage());
        }
    }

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

    /** The UsernameToken facts the policy needs: user, password type (null when absent), nonce presence. */
    record Jeton(String utilisateur, String typeMotDePasse, boolean nonce) {

        /**
         * The token WSS4J authenticates is the one in the wsse:Security header: exactly one UsernameToken may exist in
         * the whole message, as a direct child of wsse:Security, so that no decoy token elsewhere (another header,
         * the body) can lend its identity to the policy. Otherwise {@code null} (rejected).
         */
        static Jeton lire(SoapMessage message) {
            NodeList jetons = message.getDocument().getElementsByTagNameNS(WSSE_NAMESPACE, "UsernameToken");
            if (jetons.getLength() != 1 || !(jetons.item(0) instanceof Element jeton)
                    || !(jeton.getParentNode() instanceof Element securite)
                    || !WSSE_NAMESPACE.equals(securite.getNamespaceURI()) || !"Security".equals(securite.getLocalName())) {
                return null;
            }
            Element motDePasse = enfant(jeton, "Password");
            Element utilisateur = enfant(jeton, "Username");
            String type = motDePasse == null || !motDePasse.hasAttribute("Type") ? null : motDePasse.getAttribute("Type");
            return new Jeton(utilisateur == null ? "" : utilisateur.getTextContent().strip(), type,
                    enfant(jeton, "Nonce") != null);
        }

        private static Element enfant(Element parent, String nom) {
            Node noeud = parent.getElementsByTagNameNS(WSSE_NAMESPACE, nom).item(0);
            return noeud instanceof Element element ? element : null;
        }
    }
}
