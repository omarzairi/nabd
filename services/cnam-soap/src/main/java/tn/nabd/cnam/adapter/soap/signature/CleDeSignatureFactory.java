package tn.nabd.cnam.adapter.soap.signature;

import java.io.IOException;
import java.io.InputStream;
import java.math.BigInteger;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import org.bouncycastle.asn1.x500.X500Name;
import org.bouncycastle.asn1.x509.BasicConstraints;
import org.bouncycastle.asn1.x509.Extension;
import org.bouncycastle.asn1.x509.KeyUsage;
import org.bouncycastle.cert.X509v3CertificateBuilder;
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter;
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder;
import org.bouncycastle.operator.OperatorCreationException;
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder;

/**
 * Obtains the signing key: from a PKCS#12 keystore when one is configured ({@code CNAM_SIGNING_KEYSTORE}), otherwise
 * a demonstration RSA-3072 key and self-signed certificate generated in memory. The demo key lives only as long as the
 * process: it is never written to disk nor committed. Verifiers use the certificate embedded in ds:KeyInfo.
 */
public final class CleDeSignatureFactory {

    static final String SUJET_DEMO = "CN=CNAM Nabd demo signing,OU=cnam-soap,O=Nabd (simulation),C=TN";

    private CleDeSignatureFactory() {
    }

    public static CleDeSignature depuisKeystore(Path keystore, char[] motDePasse, String alias) {
        try (InputStream in = Files.newInputStream(keystore)) {
            KeyStore store = KeyStore.getInstance("PKCS12");
            store.load(in, motDePasse);
            if (!(store.getKey(alias, motDePasse) instanceof PrivateKey cle)
                    || !(store.getCertificate(alias) instanceof X509Certificate certificat)) {
                throw new IllegalStateException("No private key and X.509 certificate under alias '" + alias
                        + "' in " + keystore);
            }
            return new CleDeSignature(alias, cle, certificat);
        } catch (IOException | GeneralSecurityException e) {
            throw new IllegalStateException("Cannot read the signing keystore " + keystore, e);
        }
    }

    public static CleDeSignature demonstration(String nom, Clock clock) {
        try {
            KeyPairGenerator generateur = KeyPairGenerator.getInstance("RSA");
            generateur.initialize(3072, new SecureRandom());
            KeyPair paire = generateur.generateKeyPair();
            Instant maintenant = clock.instant();
            X500Name sujet = new X500Name(SUJET_DEMO);
            X509v3CertificateBuilder builder = new JcaX509v3CertificateBuilder(sujet,
                    new BigInteger(64, new SecureRandom()).abs().add(BigInteger.ONE),
                    Date.from(maintenant.minus(Duration.ofDays(1))), Date.from(maintenant.plus(Duration.ofDays(365))),
                    sujet, paire.getPublic());
            builder.addExtension(Extension.basicConstraints, true, new BasicConstraints(false));
            builder.addExtension(Extension.keyUsage, true,
                    new KeyUsage(KeyUsage.digitalSignature | KeyUsage.nonRepudiation));
            X509Certificate certificat = new JcaX509CertificateConverter().getCertificate(
                    builder.build(new JcaContentSignerBuilder("SHA256withRSA").build(paire.getPrivate())));
            return new CleDeSignature(nom, paire.getPrivate(), certificat);
        } catch (GeneralSecurityException | OperatorCreationException | IOException e) {
            throw new IllegalStateException("Cannot generate the demonstration signing key", e);
        }
    }
}
