package tn.nabd.cnam.domain.model;

import java.util.Arrays;

/**
 * Lettre-clé de la nomenclature des actes. {@link #code()} est la valeur exacte du contrat (casse comprise : « Cs »,
 * « Cd », « Cds »). FORFAIT désigne un acte tarifé au forfait, sans valeur de lettre.
 */
public enum LettreCle {
    C("C"),
    CS("Cs"),
    KE("KE"),
    KC("KC"),
    Z("Z"),
    E("E"),
    CD("Cd"),
    CDS("Cds"),
    D("D"),
    S("S"),
    I("I"),
    B("B"),
    P("P"),
    APB("APB"),
    KINE_SEANCE("KINE_SEANCE"),
    FORFAIT("FORFAIT");

    private final String code;

    LettreCle(String code) {
        this.code = code;
    }

    public String code() {
        return code;
    }

    public static LettreCle depuisCode(String code) {
        return Arrays.stream(values())
                .filter(lettre -> lettre.code.equals(code))
                .findFirst()
                .orElseThrow(() -> new IllegalArgumentException("Lettre-clé inconnue : " + code));
    }
}
