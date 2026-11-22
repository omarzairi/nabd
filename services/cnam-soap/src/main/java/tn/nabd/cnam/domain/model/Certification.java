package tn.nabd.cnam.domain.model;

import java.time.OffsetDateTime;
import java.util.Objects;

/** Certification statement stamped by the CNAM/DPI system on a consulted document (history, patient record). */
public record Certification(String certifiePar, OffsetDateTime dateCertification, String referenceCertification) {

    public static final String CERTIFICATEUR = "CNAM (simulation Nabd)";

    public Certification {
        Objects.requireNonNull(certifiePar, "certifiePar");
        Objects.requireNonNull(dateCertification, "dateCertification");
        Objects.requireNonNull(referenceCertification, "referenceCertification");
    }
}
