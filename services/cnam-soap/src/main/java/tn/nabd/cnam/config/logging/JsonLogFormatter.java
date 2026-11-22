package tn.nabd.cnam.config.logging;

import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.classic.spi.IThrowableProxy;
import ch.qos.logback.classic.spi.ThrowableProxyUtil;
import java.time.Instant;
import java.util.Map;
import org.springframework.boot.json.JsonWriter;
import org.springframework.boot.logging.structured.StructuredLogFormatter;
import org.springframework.core.env.Environment;

/**
 * JSON log line of the platform (one object per line): {@code timestamp, level, service, trace_id, span_id,
 * correlation_id, message} (+ {@code logger}, {@code exception}). Trace and span ids come from the logging MDC, filled
 * by the OpenTelemetry Java agent ({@code trace_id}/{@code span_id}) or Micrometer ({@code traceId}/{@code spanId}).
 */
public class JsonLogFormatter implements StructuredLogFormatter<ILoggingEvent> {

    private final JsonWriter<ILoggingEvent> writer;

    public JsonLogFormatter(Environment environment) {
        String service = environment.getProperty("OTEL_SERVICE_NAME",
                environment.getProperty("spring.application.name", "cnam-soap"));
        this.writer = JsonWriter.<ILoggingEvent>of(members -> {
            members.add("timestamp", event -> Instant.ofEpochMilli(event.getTimeStamp()).toString());
            members.add("level", event -> event.getLevel().toString());
            members.add("service", service);
            members.add("trace_id", event -> mdc(event, "trace_id", "traceId"));
            members.add("span_id", event -> mdc(event, "span_id", "spanId"));
            members.add("correlation_id", event -> mdc(event, "correlation_id", "correlationId"));
            members.add("logger", ILoggingEvent::getLoggerName);
            members.add("message", ILoggingEvent::getFormattedMessage);
            members.add("exception", JsonLogFormatter::exception).whenNotNull();
        }).withNewLineAtEnd();
    }

    @Override
    public String format(ILoggingEvent event) {
        return writer.writeToString(event);
    }

    private static String mdc(ILoggingEvent event, String key, String alternative) {
        Map<String, String> mdc = event.getMDCPropertyMap();
        if (mdc == null) {
            return null;
        }
        String value = mdc.get(key);
        return value != null ? value : mdc.get(alternative);
    }

    private static String exception(ILoggingEvent event) {
        IThrowableProxy throwable = event.getThrowableProxy();
        return throwable == null ? null : ThrowableProxyUtil.asString(throwable);
    }
}
