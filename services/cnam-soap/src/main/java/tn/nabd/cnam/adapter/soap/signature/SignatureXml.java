package tn.nabd.cnam.adapter.soap.signature;

import java.security.GeneralSecurityException;
import java.util.List;
import java.util.Objects;
import javax.xml.crypto.MarshalException;
import javax.xml.crypto.XMLStructure;
import javax.xml.crypto.dsig.CanonicalizationMethod;
import javax.xml.crypto.dsig.DigestMethod;
import javax.xml.crypto.dsig.Reference;
import javax.xml.crypto.dsig.SignatureMethod;
import javax.xml.crypto.dsig.SignedInfo;
import javax.xml.crypto.dsig.Transform;
import javax.xml.crypto.dsig.XMLSignatureException;
import javax.xml.crypto.dsig.XMLSignatureFactory;
import javax.xml.crypto.dsig.dom.DOMSignContext;
import javax.xml.crypto.dsig.keyinfo.KeyInfo;
import javax.xml.crypto.dsig.keyinfo.KeyInfoFactory;
import javax.xml.crypto.dsig.spec.C14NMethodParameterSpec;
import javax.xml.crypto.dsig.spec.TransformParameterSpec;
import org.w3c.dom.Element;

/**
 * Enveloped XML signature (W3C XMLDSig) of a certified document, as required by the contract: exclusive C14N,
 * RSA-SHA256, SHA-256 digest, {@code Reference URI="#{Id}"} with the enveloped-signature transform, ds:Signature
 * appended as the last child, KeyInfo = KeyName + X509Data (certificate).
 */
public final class SignatureXml {

    private final CleDeSignature cle;
    private final XMLSignatureFactory fabrique = XMLSignatureFactory.getInstance("DOM");

    public SignatureXml(CleDeSignature cle) {
        this.cle = Objects.requireNonNull(cle, "cle");
    }

    /** Signs {@code document} in place; its {@code Id} attribute (xs:ID) is the signed reference. */
    public void signer(Element document) {
        String id = document.getAttribute("Id");
        if (id.isEmpty()) {
            throw new IllegalArgumentException("the signed element needs an Id attribute");
        }
        document.setIdAttributeNS(null, "Id", true);
        try {
            Reference reference = fabrique.newReference("#" + id,
                    fabrique.newDigestMethod(DigestMethod.SHA256, null),
                    List.of(fabrique.newTransform(Transform.ENVELOPED, (TransformParameterSpec) null),
                            fabrique.newTransform(CanonicalizationMethod.EXCLUSIVE, (TransformParameterSpec) null)),
                    null, null);
            SignedInfo signedInfo = fabrique.newSignedInfo(
                    fabrique.newCanonicalizationMethod(CanonicalizationMethod.EXCLUSIVE, (C14NMethodParameterSpec) null),
                    fabrique.newSignatureMethod(SignatureMethod.RSA_SHA256, null),
                    List.of(reference));
            KeyInfoFactory keyInfos = fabrique.getKeyInfoFactory();
            KeyInfo keyInfo = keyInfos.newKeyInfo(List.<XMLStructure>of(
                    keyInfos.newKeyName(cle.nom()),
                    keyInfos.newX509Data(List.of(cle.certificat()))));
            DOMSignContext contexte = new DOMSignContext(cle.clePrivee(), document);
            contexte.setDefaultNamespacePrefix("ds");
            fabrique.newXMLSignature(signedInfo, keyInfo).sign(contexte);
        } catch (GeneralSecurityException | MarshalException | XMLSignatureException e) {
            throw new IllegalStateException("Cannot sign the certified document " + id, e);
        }
    }
}
