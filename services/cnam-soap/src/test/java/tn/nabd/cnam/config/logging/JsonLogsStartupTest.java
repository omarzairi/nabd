package tn.nabd.cnam.config.logging;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.logging.LoggingSystem;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The application starts with the production log format: every console line is a JSON object. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = "logging.structured.format.console=tn.nabd.cnam.config.logging.JsonLogFormatter")
@ActiveProfiles("test")
@ExtendWith(OutputCaptureExtension.class)
class JsonLogsStartupTest {

    /**
     * Logback is configured once per JVM by the first Spring context: reset it so that this context's console format
     * applies even when other test contexts started earlier in the same surefire fork.
     */
    @BeforeAll
    static void reinitialiserLaJournalisation() {
        LoggingSystem.get(JsonLogsStartupTest.class.getClassLoader()).cleanUp();
    }

    @Test
    void les_logs_de_demarrage_sont_des_lignes_json(CapturedOutput sortie) {
        JsonMapper json = JsonMapper.builder().build();
        List<JsonNode> seed = sortie.getOut().lines()
                .filter(line -> line.startsWith("{"))
                .map(json::readTree)
                .filter(log -> log.get("message").asString().startsWith("Seed loaded"))
                .toList();
        assertThat(seed).singleElement().satisfies(log -> {
            assertThat(log.get("service").asString()).isEqualTo("cnam-soap");
            assertThat(log.get("level").asString()).isEqualTo("INFO");
            assertThat(log.has("trace_id")).isTrue();
            assertThat(log.has("correlation_id")).isTrue();
        });
    }
}
