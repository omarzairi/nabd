package tn.nabd.cnam.adapter.soap;

import jakarta.xml.bind.JAXBContext;
import jakarta.xml.bind.JAXBException;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.Locale;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.Ordered;
import org.springframework.stereotype.Component;
import org.springframework.ws.context.MessageContext;
import org.springframework.ws.server.EndpointExceptionResolver;
import org.springframework.ws.soap.SoapBody;
import org.springframework.ws.soap.SoapFault;
import org.springframework.ws.soap.SoapMessage;
import tn.nabd.cnam.domain.CnamBusinessException;
import tn.nabd.cnam.domain.RequeteInvalideException;
import tn.nabd.cnam.v1.CnamFault;
import tn.nabd.cnam.v1.CodeErreur;
import tn.nabd.cnam.v1.ObjectFactory;

/**
 * Renders every exception of an endpoint as a SOAP fault (SOAP 1.1 and 1.2):
 * <ul>
 *   <li>{@link CnamBusinessException} → {@code Client}/{@code Sender} fault, short French faultstring, detail
 *       {@code cnamFault} (codeErreur, message, identifiantUnique, horodatage) — the contract's business fault;</li>
 *   <li>{@link RequeteInvalideException} → {@code Client}/{@code Sender} fault without detail;</li>
 *   <li>anything else → {@code Server}/{@code Receiver} fault with a generic message (internals are logged, not
 *       returned).</li>
 * </ul>
 */
@Component
public class CnamFaultResolver implements EndpointExceptionResolver, Ordered {

    private static final Logger LOG = LoggerFactory.getLogger(CnamFaultResolver.class);
    private static final ObjectFactory FAUTES = new ObjectFactory();

    private final Clock clock;
    private final JAXBContext jaxb;

    public CnamFaultResolver(Clock clock) throws JAXBException {
        this.clock = clock;
        this.jaxb = JAXBContext.newInstance(CnamFault.class);
    }

    @Override
    public int getOrder() {
        return Ordered.HIGHEST_PRECEDENCE;
    }

    @Override
    public boolean resolveException(MessageContext messageContext, Object endpoint, Exception exception) {
        if (!(messageContext.getResponse() instanceof SoapMessage reponse)) {
            return false;
        }
        SoapBody body = reponse.getSoapBody();
        switch (exception) {
            case CnamBusinessException metier -> {
                LOG.info("Business fault {} returned", metier.codeErreur());
                SoapFault fault = body.addClientOrSenderFault(libelle(metier), Locale.FRENCH);
                CnamFault detail = new CnamFault();
                detail.setCodeErreur(CodeErreur.valueOf(metier.codeErreur().name()));
                detail.setMessage(metier.getMessage());
                detail.setIdentifiantUnique(metier.identifiantUnique());
                detail.setHorodatage(OffsetDateTime.now(clock).truncatedTo(ChronoUnit.SECONDS));
                try {
                    jaxb.createMarshaller().marshal(FAUTES.createCnamFault(detail), fault.addFaultDetail().getResult());
                } catch (JAXBException e) {
                    throw new IllegalStateException("Cannot marshal the cnamFault detail", e);
                }
            }
            case RequeteInvalideException invalide -> body.addClientOrSenderFault(invalide.getMessage(), Locale.FRENCH);
            default -> {
                LOG.error("Unexpected error while processing a SOAP request", exception);
                body.addServerOrReceiverFault("Erreur interne du service CNAM.", Locale.FRENCH);
            }
        }
        return true;
    }

    /** Short French faultstring; the detailed message travels in cnamFault/message. */
    static String libelle(CnamBusinessException exception) {
        return switch (exception.codeErreur()) {
            case ASSURE_INCONNU -> "Assuré inconnu.";
            case DROITS_FERMES -> "Droits fermés à la date des soins.";
            case CARTE_EXPIREE -> "Carte de soins expirée.";
            case PLAFOND_ATTEINT -> "Plafond annuel atteint.";
            case DELAI_DEPOT_DEPASSE -> "Délai de dépôt dépassé.";
            case MEDECIN_FAMILLE_REQUIS -> "Orientation par le médecin de famille requise.";
            case ACCORD_PREALABLE_REQUIS -> "Accord préalable requis.";
            case PRESTATAIRE_NON_CONVENTIONNE -> "Prestataire non conventionné.";
            case MEDICAMENT_NON_REMBOURSABLE -> "Médicament non remboursable.";
        };
    }
}
