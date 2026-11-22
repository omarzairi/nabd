package tn.nabd.hub.adapters.outbound.soap;

import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;

/**
 * Lexical conversions between XML Schema date types and java.time, referenced by the JAXB bindings
 * ({@code src/main/xjb/cnam-bindings.xjb}). Kept in Java because the generated JAXB adapters call it statically.
 */
public final class XmlDates {

    private XmlDates() {
    }

    /** Parses an {@code xs:date}; an optional timezone suffix is ignored (civil dates). */
    public static LocalDate parseDate(String value) {
        String text = value.trim();
        return LocalDate.parse(text.length() > 10 ? text.substring(0, 10) : text);
    }

    public static String printDate(LocalDate value) {
        return value.toString();
    }

    /** Parses an {@code xs:dateTime}; a value without offset is read as UTC. */
    public static Instant parseDateTime(String value) {
        String text = value.trim();
        boolean hasOffset = text.endsWith("Z") || text.matches(".*[+-]\\d{2}:\\d{2}$");
        return OffsetDateTime.parse(hasOffset ? text : text + "Z").toInstant();
    }

    public static String printDateTime(Instant value) {
        return DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(value.truncatedTo(ChronoUnit.MILLIS).atOffset(ZoneOffset.UTC));
    }

    public static Integer parseYear(String value) {
        return Integer.valueOf(value.trim().substring(0, 4));
    }

    public static String printYear(Integer value) {
        return String.format("%04d", value);
    }
}
