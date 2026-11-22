package tn.nabd.cnam.application.port;

/** Outbound port: unique, monotonic number of the certified extracts (history, patient record). */
public interface SequenceCertification {

    long suivant();
}
