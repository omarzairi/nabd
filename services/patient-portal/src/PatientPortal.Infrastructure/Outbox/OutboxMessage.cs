namespace PatientPortal.Infrastructure.Outbox;

/// <summary>
/// Row of the <i>Transactional Outbox</i> [MS-OUTBOX]: a CloudEvent (binary mode) waiting to be published to Kafka.
/// Inserted by the same <c>SaveChanges</c> (hence the same database transaction) as the aggregate change it reports.
/// </summary>
public sealed class OutboxMessage
{
    /// <summary><c>ce_id</c> — consumers deduplicate on it.</summary>
    public Guid Id { get; set; }

    public required string Topic { get; set; }

    /// <summary>Kafka key = patientId (per-patient ordering).</summary>
    public required string MessageKey { get; set; }

    /// <summary><c>ce_type</c>, e.g. <c>tn.nabd.portal.appointment.booked.v1</c>.</summary>
    public required string Type { get; set; }

    /// <summary><c>ce_source</c> = <c>/nabd/patient-portal</c>.</summary>
    public required string Source { get; set; }

    /// <summary><c>ce_subject</c> = patientId.</summary>
    public required string Subject { get; set; }

    /// <summary><c>ce_time</c>: when the fact happened.</summary>
    public DateTime OccurredAt { get; set; }

    public required string ContentType { get; set; }

    /// <summary>JSON payload (contracts/jsonschema/portal.*.v1.schema.json).</summary>
    public required string Payload { get; set; }

    /// <summary>W3C trace context of the request that produced the event.</summary>
    public required string TraceParent { get; set; }

    /// <summary><c>correlationid</c> header (alertId, or the root event id).</summary>
    public required string CorrelationId { get; set; }

    public DateTime CreatedAt { get; set; }

    public DateTime? PublishedAt { get; set; }

    public int Attempts { get; set; }

    public DateTime? NextAttemptAt { get; set; }

    public string? LastError { get; set; }

    /// <summary>
    /// Set when the message failed <see cref="OutboxOptions.MaxAttempts"/> times (poison message): the relay stops
    /// retrying it and keeps the later events of the same key behind it until an operator replays it (clears the
    /// column) or discards it.
    /// </summary>
    public DateTime? ParkedAt { get; set; }
}
