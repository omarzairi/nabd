package tn.nabd.hub.config

import ch.qos.logback.classic.spi.ILoggingEvent
import ch.qos.logback.classic.spi.ThrowableProxyUtil
import org.springframework.boot.logging.structured.StructuredLogFormatter
import java.time.Instant

/**
 * JSON log line of the Nabd platform: `timestamp, level, service, trace_id, span_id, correlation_id, message`
 * (+ `logger`, and `error` with the stack trace when there is one). `trace_id` / `span_id` come from the
 * OpenTelemetry agent (logback MDC); without the agent they are derived from the inbound `traceparent` header.
 * Enabled by `logging.structured.format.console` in `application.yml`.
 */
class NabdJsonLogFormatter : StructuredLogFormatter<ILoggingEvent> {

    private val service: String = System.getenv("OTEL_SERVICE_NAME") ?: "integration-hub"

    override fun format(event: ILoggingEvent): String {
        val mdc = event.mdcPropertyMap
        val traceparent = mdc["traceparent"]?.split('-')
        val json = StringBuilder(256)
        json.append('{')
        field(json, "timestamp", Instant.ofEpochMilli(event.timeStamp).toString(), first = true)
        field(json, "level", event.level.toString())
        field(json, "service", service)
        field(json, "trace_id", mdc["trace_id"] ?: traceparent?.getOrNull(1) ?: "")
        field(json, "span_id", mdc["span_id"] ?: traceparent?.getOrNull(2) ?: "")
        field(json, "correlation_id", mdc["correlation_id"] ?: "")
        field(json, "logger", event.loggerName)
        field(json, "message", event.formattedMessage ?: "")
        event.throwableProxy?.let { field(json, "error", ThrowableProxyUtil.asString(it)) }
        json.append("}\n")
        return json.toString()
    }

    private fun field(json: StringBuilder, name: String, value: String, first: Boolean = false) {
        if (!first) json.append(',')
        json.append('"').append(name).append("\":\"")
        for (char in value) {
            when (char) {
                '"' -> json.append("\\\"")
                '\\' -> json.append("\\\\")
                '\n' -> json.append("\\n")
                '\r' -> json.append("\\r")
                '\t' -> json.append("\\t")
                else -> if (char < ' ') json.append(String.format("\\u%04x", char.code)) else json.append(char)
            }
        }
        json.append('"')
    }
}
