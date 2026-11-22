package tn.nabd.cnam.adapter.soap.jaxb;

import jakarta.xml.bind.annotation.adapters.XmlAdapter;
import java.time.Year;

/** Maps {@code xs:gYear} (administrative year, e.g. {@code 2026}) to {@link Year}. */
public final class YearAdapter extends XmlAdapter<String, Year> {

    @Override
    public Year unmarshal(String value) {
        if (value == null) {
            return null;
        }
        String text = value.trim();
        // xs:gYear may carry a time-zone suffix (2026Z, 2026+01:00): keep the four-digit year only.
        return Year.of(Integer.parseInt(text.substring(0, 4)));
    }

    @Override
    public String marshal(Year value) {
        return value == null ? null : String.format("%04d", value.getValue());
    }
}
