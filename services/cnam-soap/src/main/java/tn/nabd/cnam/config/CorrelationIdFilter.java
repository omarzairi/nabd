package tn.nabd.cnam.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import java.util.regex.Pattern;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * <b>Correlation Identifier</b> [EIP]: reads {@code X-Correlation-Id} (or the platform's {@code correlationid}
 * header), generates one when absent or malformed, exposes it to the logs (MDC {@code correlation_id}) and echoes it
 * in the response.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class CorrelationIdFilter extends OncePerRequestFilter {

    public static final String HEADER = "X-Correlation-Id";
    static final String PLATFORM_HEADER = "correlationid";
    static final String MDC_KEY = "correlation_id";
    /** Accepted values only (no log injection): UUIDs and similar opaque identifiers. */
    private static final Pattern VALID = Pattern.compile("[A-Za-z0-9._:-]{1,128}");

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String correlationId = valide(request.getHeader(HEADER));
        if (correlationId == null) {
            correlationId = valide(request.getHeader(PLATFORM_HEADER));
        }
        if (correlationId == null) {
            correlationId = UUID.randomUUID().toString();
        }
        MDC.put(MDC_KEY, correlationId);
        response.setHeader(HEADER, correlationId);
        try {
            chain.doFilter(request, response);
        } finally {
            MDC.remove(MDC_KEY);
        }
    }

    private static String valide(String value) {
        return value != null && VALID.matcher(value).matches() ? value : null;
    }
}
