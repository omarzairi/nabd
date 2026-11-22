package tn.nabd.cnam.adapter.soap;

import jakarta.xml.bind.JAXBContext;
import jakarta.xml.bind.JAXBException;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.parsers.ParserConfigurationException;
import org.springframework.ws.server.endpoint.annotation.Endpoint;
import org.springframework.ws.server.endpoint.annotation.PayloadRoot;
import org.springframework.ws.server.endpoint.annotation.RequestPayload;
import org.springframework.ws.server.endpoint.annotation.ResponsePayload;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import tn.nabd.cnam.adapter.soap.signature.SignatureXml;
import tn.nabd.cnam.application.VerifierDroitsCnam;
import tn.nabd.cnam.domain.liquidation.FeuilleCertifiee;
import tn.nabd.cnam.v1.ComparerPrisesEnCharge;
import tn.nabd.cnam.v1.ComparerPrisesEnChargeResponse;
import tn.nabd.cnam.v1.ConsulterDossierPatient;
import tn.nabd.cnam.v1.ConsulterDossierPatientResponse;
import tn.nabd.cnam.v1.ConsulterHistorique;
import tn.nabd.cnam.v1.ConsulterHistoriqueResponse;
import tn.nabd.cnam.v1.EmettreFeuilleDeSoins;
import tn.nabd.cnam.v1.EmettreFeuilleDeSoinsResponse;
import tn.nabd.cnam.v1.VerifierDroitsCNAM;
import tn.nabd.cnam.v1.VerifierDroitsCNAMResponse;

/**
 * SOAP endpoint of the {@code CnamPortType} (document/literal wrapped, SOAP 1.1 and 1.2): dispatch by payload root,
 * translation to the domain ({@link SoapMapper}), use case, translation back. Business faults are rendered by
 * {@link CnamFaultResolver}.
 */
@Endpoint
public class CnamEndpoint {

    static final String NAMESPACE = "http://nabd.tn/cnam/v1";

    private final VerifierDroitsCnam verifierDroits;
    private final tn.nabd.cnam.application.EmettreFeuilleDeSoins emettreFeuille;
    private final tn.nabd.cnam.application.ConsulterHistorique consulterHistorique;
    private final tn.nabd.cnam.application.ComparerPrisesEnCharge comparerPrisesEnCharge;
    private final tn.nabd.cnam.application.ConsulterDossierPatient consulterDossierPatient;
    private final SignatureXml signature;
    private final JAXBContext jaxb;

    public CnamEndpoint(VerifierDroitsCnam verifierDroits, tn.nabd.cnam.application.EmettreFeuilleDeSoins emettreFeuille,
                        tn.nabd.cnam.application.ConsulterHistorique consulterHistorique,
                        tn.nabd.cnam.application.ComparerPrisesEnCharge comparerPrisesEnCharge,
                        tn.nabd.cnam.application.ConsulterDossierPatient consulterDossierPatient, SignatureXml signature)
            throws JAXBException {
        this.verifierDroits = verifierDroits;
        this.emettreFeuille = emettreFeuille;
        this.consulterHistorique = consulterHistorique;
        this.comparerPrisesEnCharge = comparerPrisesEnCharge;
        this.consulterDossierPatient = consulterDossierPatient;
        this.signature = signature;
        this.jaxb = JAXBContext.newInstance(EmettreFeuilleDeSoinsResponse.class);
    }

    @PayloadRoot(namespace = NAMESPACE, localPart = "verifierDroitsCNAM")
    @ResponsePayload
    public VerifierDroitsCNAMResponse verifierDroitsCNAM(@RequestPayload VerifierDroitsCNAM requete) {
        VerifierDroitsCNAMResponse reponse = new VerifierDroitsCNAMResponse();
        reponse.setDroitsAssurance(SoapMapper.droitsAssurance(verifierDroits.executer(
                requete.getIdentifiantUnique(),
                SoapMapper.beneficiaire(requete.getQualite(), requete.getRang()),
                requete.getDateSoins(),
                requete.getCodeConventionnel(),
                SoapMapper.typePrestation(requete.getTypePrestation()))));
        return reponse;
    }

    /** The certified sheet is returned as a DOM element carrying its enveloped XMLDSig signature. */
    @PayloadRoot(namespace = NAMESPACE, localPart = "emettreFeuilleDeSoins")
    @ResponsePayload
    public Element emettreFeuilleDeSoins(@RequestPayload EmettreFeuilleDeSoins requete)
            throws JAXBException, ParserConfigurationException {
        FeuilleCertifiee feuille = emettreFeuille.executer(SoapMapper.feuilleDeSoins(requete.getFeuilleDeSoins()));
        EmettreFeuilleDeSoinsResponse reponse = new EmettreFeuilleDeSoinsResponse();
        reponse.setFeuilleDeSoinsCertifiee(SoapMapper.feuilleCertifiee(feuille));

        DocumentBuilderFactory fabrique = DocumentBuilderFactory.newInstance();
        fabrique.setNamespaceAware(true);
        Document document = fabrique.newDocumentBuilder().newDocument();
        jaxb.createMarshaller().marshal(reponse, document);
        Element certifiee = (Element) document.getDocumentElement()
                .getElementsByTagNameNS(NAMESPACE, "feuilleDeSoinsCertifiee").item(0);
        signature.signer(certifiee);
        return document.getDocumentElement();
    }

    @PayloadRoot(namespace = NAMESPACE, localPart = "consulterHistorique")
    @ResponsePayload
    public ConsulterHistoriqueResponse consulterHistorique(@RequestPayload ConsulterHistorique requete) {
        ConsulterHistoriqueResponse reponse = new ConsulterHistoriqueResponse();
        reponse.setHistoriqueMedical(SoapMapper.historique(consulterHistorique.executer(
                requete.getIdentifiantUnique(), requete.getDateDebut(), requete.getDateFin())));
        return reponse;
    }

    @PayloadRoot(namespace = NAMESPACE, localPart = "comparerPrisesEnCharge")
    @ResponsePayload
    public ComparerPrisesEnChargeResponse comparerPrisesEnCharge(@RequestPayload ComparerPrisesEnCharge requete) {
        ComparerPrisesEnChargeResponse reponse = new ComparerPrisesEnChargeResponse();
        reponse.setComparaison(SoapMapper.comparaison(comparerPrisesEnCharge.executer(
                requete.getIdentifiantUnique(),
                SoapMapper.prestation(requete.getPrestationA()),
                SoapMapper.prestation(requete.getPrestationB()))));
        return reponse;
    }

    @PayloadRoot(namespace = NAMESPACE, localPart = "consulterDossierPatient")
    @ResponsePayload
    public ConsulterDossierPatientResponse consulterDossierPatient(@RequestPayload ConsulterDossierPatient requete) {
        ConsulterDossierPatientResponse reponse = new ConsulterDossierPatientResponse();
        reponse.setDossierPatient(SoapMapper.dossierPatient(consulterDossierPatient.executer(
                requete.getIdentifiantUnique())));
        return reponse;
    }
}
