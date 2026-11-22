package tn.nabd.cnam.domain;

/**
 * Semantically invalid request that the XSD cannot catch (e.g. a deposit date before the care date). Not a business
 * outcome: rendered as a plain SOAP {@code Client}/{@code Sender} fault without {@code cnamFault} detail.
 */
public final class RequeteInvalideException extends RuntimeException {

    public RequeteInvalideException(String message) {
        super(message);
    }
}
