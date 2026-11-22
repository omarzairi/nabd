package tn.nabd.cnam.config.logging;

import static org.assertj.core.api.Assertions.assertThat;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.LoggerContext;
import ch.qos.logback.classic.spi.LoggingEvent;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class JsonLogFormatterTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private final LoggerContext logback = new LoggerContext();

    private JsonNode formater(LoggingEvent event, MockEnvironment environment) {
        String line = new JsonLogFormatter(environment).format(event);
        assertThat(line).endsWith("\n").doesNotContain("\n{");
        return JSON.readTree(line);
    }

    @Test
    void ligne_json_avec_les_champs_de_la_plateforme() {
        LoggingEvent event = new LoggingEvent("fqcn", logback.getLogger("tn.nabd.cnam.Test"), Level.INFO,
                "Feuille {} émise", null, new Object[] {"BS-2026-000101"});
        event.setTimeStamp(1_795_000_000_000L);
        event.setMDCPropertyMap(Map.of("trace_id", "4bf92f3577b34da6a3ce929d0e0e4736", "span_id", "00f067aa0ba902b7",
                "correlation_id", "0190a000-0000-7000-8005-000000000001"));

        JsonNode log = formater(event, new MockEnvironment().withProperty("OTEL_SERVICE_NAME", "cnam-soap"));

        assertThat(log.get("timestamp").asString()).isEqualTo("2026-11-18T11:06:40Z");
        assertThat(log.get("level").asString()).isEqualTo("INFO");
        assertThat(log.get("service").asString()).isEqualTo("cnam-soap");
        assertThat(log.get("trace_id").asString()).isEqualTo("4bf92f3577b34da6a3ce929d0e0e4736");
        assertThat(log.get("span_id").asString()).isEqualTo("00f067aa0ba902b7");
        assertThat(log.get("correlation_id").asString()).isEqualTo("0190a000-0000-7000-8005-000000000001");
        assertThat(log.get("message").asString()).isEqualTo("Feuille BS-2026-000101 émise");
        assertThat(log.has("exception")).isFalse();
    }

    @Test
    void identifiants_de_trace_absents_ecrits_null_et_exception_incluse() {
        LoggingEvent event = new LoggingEvent("fqcn", logback.getLogger("x"), Level.ERROR, "boom",
                new IllegalStateException("cause"), null);
        event.setMDCPropertyMap(Map.of("traceId", "abc"));

        JsonNode log = formater(event, new MockEnvironment().withProperty("spring.application.name", "cnam-soap"));

        assertThat(log.get("service").asString()).isEqualTo("cnam-soap");
        assertThat(log.get("trace_id").asString()).isEqualTo("abc");
        assertThat(log.get("span_id").isNull()).isTrue();
        assertThat(log.get("correlation_id").isNull()).isTrue();
        assertThat(log.get("exception").asString()).contains("IllegalStateException: cause");
    }
}
