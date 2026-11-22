using PatientPortal.Infrastructure.Serialization;

namespace PatientPortal.Infrastructure.Outbox;

/// <summary>
/// CloudEvents 1.0 Kafka protocol binding, <b>binary mode</b>: attributes travel as <c>ce_*</c> headers and the Kafka
/// value is the bare JSON payload (AsyncAPI trait <c>CloudEventsBinary</c>).
/// </summary>
public static class CloudEventHeaders
{
    public const string SpecVersion = "1.0";

    /// <param name="traceParent">Trace context of the producer span when one exists, else the request's stored one.</param>
    public static IReadOnlyList<KeyValuePair<string, string>> For(OutboxMessage message, string? traceParent = null)
    {
        ArgumentNullException.ThrowIfNull(message);
        return
        [
            new("ce_specversion", SpecVersion),
            new("ce_id", message.Id.ToString()),
            new("ce_source", message.Source),
            new("ce_type", message.Type),
            new("ce_time", UtcDateTimeJsonConverter.Format(message.OccurredAt)),
            new("ce_subject", message.Subject),
            new("content-type", message.ContentType),
            new("traceparent", traceParent ?? message.TraceParent),
            new("correlationid", message.CorrelationId),
        ];
    }
}
