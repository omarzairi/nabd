package tn.nabd.cnam.domain;

import java.util.Objects;

/**
 * Business rule violation of the CNAM system. Rendered as a SOAP {@code Client}/{@code Sender} fault whose detail is
 * {@code cnamFault} (code, French message, insured identifier).
 */
public final class CnamBusinessException extends RuntimeException {

    private final CodeErreur codeErreur;
    private final String identifiantUnique;

    public CnamBusinessException(CodeErreur codeErreur, String message, String identifiantUnique) {
        super(Objects.requireNonNull(message, "message"));
        this.codeErreur = Objects.requireNonNull(codeErreur, "codeErreur");
        this.identifiantUnique = identifiantUnique;
    }

    public CodeErreur codeErreur() {
        return codeErreur;
    }

    /** Identifiant unique concerné, ou {@code null}. */
    public String identifiantUnique() {
        return identifiantUnique;
    }
}
