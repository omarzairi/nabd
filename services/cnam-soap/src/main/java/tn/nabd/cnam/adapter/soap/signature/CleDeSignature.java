package tn.nabd.cnam.adapter.soap.signature;

import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.Objects;

/** Private key and certificate used to sign the certified care sheets; {@code nom} is published in ds:KeyName. */
public record CleDeSignature(String nom, PrivateKey clePrivee, X509Certificate certificat) {

    public CleDeSignature {
        Objects.requireNonNull(nom, "nom");
        Objects.requireNonNull(clePrivee, "clePrivee");
        Objects.requireNonNull(certificat, "certificat");
    }

    @Override
    public String toString() {
        return "CleDeSignature[" + nom + ", " + certificat.getSubjectX500Principal().getName() + "]";
    }
}
