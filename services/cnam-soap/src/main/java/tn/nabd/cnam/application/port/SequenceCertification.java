package tn.nabd.cnam.application.port;

/**
 * Outbound port: unique, monotonic number of the certified extracts (history, patient record). Backed by a database
 * sequence: callers must not run in a read-only transaction.
 */
public interface SequenceCertification {

    long suivant();
}
