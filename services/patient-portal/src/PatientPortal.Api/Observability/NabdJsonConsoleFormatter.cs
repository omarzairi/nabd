using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Unicode;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Logging.Console;

namespace PatientPortal.Api.Observability;

/// <summary>
/// One JSON object per line with the platform's log fields (design spec §11):
/// <c>timestamp, level, service, trace_id, span_id, correlation_id, message</c> (+ <c>category</c>, <c>exception</c>).
/// </summary>
public sealed class NabdJsonConsoleFormatter() : ConsoleFormatter(FormatterName)
{
    public const string FormatterName = "nabd-json";
    public const string CorrelationScopeKey = "correlation_id";

    private static readonly JsonWriterOptions WriterOptions = new() { Encoder = JavaScriptEncoder.Create(UnicodeRanges.All) };

    public static string ServiceName { get; set; } = "patient-portal";

    public override void Write<TState>(in LogEntry<TState> logEntry, IExternalScopeProvider? scopeProvider, TextWriter textWriter)
    {
        ArgumentNullException.ThrowIfNull(textWriter);
        var message = logEntry.Formatter?.Invoke(logEntry.State, logEntry.Exception);
        if (message is null && logEntry.Exception is null)
        {
            return;
        }

        string? correlationId = null;
        scopeProvider?.ForEachScope(
            (scope, _) =>
            {
                if (scope is IEnumerable<KeyValuePair<string, object?>> pairs)
                {
                    foreach (var pair in pairs.Where(p => p.Key == CorrelationScopeKey))
                    {
                        correlationId = pair.Value?.ToString();
                    }
                }
            },
            (object?)null);

        var activity = Activity.Current;
        using var buffer = new MemoryStream();
        using (var json = new Utf8JsonWriter(buffer, WriterOptions))
        {
            json.WriteStartObject();
            json.WriteString("timestamp", DateTimeOffset.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture));
            json.WriteString("level", Level(logEntry.LogLevel));
            json.WriteString("service", ServiceName);
            WriteOptional(json, "trace_id", activity?.TraceId.ToHexString());
            WriteOptional(json, "span_id", activity?.SpanId.ToHexString());
            WriteOptional(json, "correlation_id", correlationId);
            json.WriteString("message", message ?? logEntry.Exception!.Message);
            json.WriteString("category", logEntry.Category);
            if (logEntry.Exception is not null)
            {
                json.WriteString("exception", logEntry.Exception.ToString());
            }

            json.WriteEndObject();
        }

        textWriter.WriteLine(Encoding.UTF8.GetString(buffer.GetBuffer(), 0, (int)buffer.Length));
    }

    private static void WriteOptional(Utf8JsonWriter json, string name, string? value)
    {
        if (value is null)
        {
            json.WriteNull(name);
        }
        else
        {
            json.WriteString(name, value);
        }
    }

    private static string Level(LogLevel level) => level switch
    {
        LogLevel.Trace => "TRACE",
        LogLevel.Debug => "DEBUG",
        LogLevel.Information => "INFO",
        LogLevel.Warning => "WARN",
        LogLevel.Error => "ERROR",
        LogLevel.Critical => "FATAL",
        _ => "INFO",
    };
}
