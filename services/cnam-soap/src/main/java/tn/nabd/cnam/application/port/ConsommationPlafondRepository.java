package tn.nabd.cnam.application.port;

/** Outbound port: amount of the annual ceiling already consumed by an insured for an exercise. */
public interface ConsommationPlafondRepository {

    /** Opening balance of the exercise plus the ceiling imputations of the sheets issued since. */
    long consomme(String identifiantUnique, int exercice);
}
