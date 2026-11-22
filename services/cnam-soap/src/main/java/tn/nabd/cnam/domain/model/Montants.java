package tn.nabd.cnam.domain.model;

import java.math.BigDecimal;
import java.math.RoundingMode;

/** Arithmetic on amounts in integer millimes (1 TND = 1000 millimes). */
public final class Montants {

    private Montants() {
    }

    /** {@code taux} % of {@code base}, rounded half-up to the millime. */
    public static long pourcentage(long base, int taux) {
        if (base < 0 || taux < 0 || taux > 100) {
            throw new IllegalArgumentException("base " + base + ", taux " + taux);
        }
        return Math.addExact(Math.multiplyExact(base, taux), 50) / 100;
    }

    /** {@code coefficient × valeurUnitaire}, rounded half-up to the millime. */
    public static long multiplier(BigDecimal coefficient, long valeurUnitaire) {
        return coefficient.multiply(BigDecimal.valueOf(valeurUnitaire))
                .setScale(0, RoundingMode.HALF_UP)
                .longValueExact();
    }

    /** French display of an amount: 45000 → « 45,000 TND ». */
    public static String enDinars(long millimes) {
        return String.format("%d,%03d TND", millimes / 1000, Math.abs(millimes % 1000));
    }
}
