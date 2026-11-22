using System.Diagnostics;
using System.Text.Json;
using PatientPortal.Domain.Emergency;
using PatientPortal.Domain.Events;
using PatientPortal.Domain.Patients;
using PatientPortal.Domain.Scheduling;
using PatientPortal.Infrastructure.Serialization;

namespace PatientPortal.Infrastructure.Outbox;

/// <summary>
/// <i>Message Translator</i>: domain event → CloudEvent envelope (topic, <c>ce_type</c>, key, headers) + JSON payload
/// matching <c>contracts/jsonschema/portal.*.v1.schema.json</c> (AsyncAPI channels <c>nabd.portal.*.v1</c>).
/// </summary>
public static class OutboxMessageFactory
{
    public const string Source = "/nabd/patient-portal";
    public const string AppointmentsTopic = "nabd.portal.appointments.v1";
    public const string DispatchesTopic = "nabd.portal.dispatches.v1";
    public const string AppointmentBookedType = "tn.nabd.portal.appointment.booked.v1";
    public const string AppointmentCancelledType = "tn.nabd.portal.appointment.cancelled.v1";
    public const string AppointmentRescheduledType = "tn.nabd.portal.appointment.rescheduled.v1";
    public const string AmbulanceDispatchedType = "tn.nabd.portal.ambulance.dispatched.v1";
    public const string AmbulanceCancelledType = "tn.nabd.portal.ambulance.cancelled.v1";

    public static OutboxMessage Create(IDomainEvent domainEvent, DateTime now)
    {
        ArgumentNullException.ThrowIfNull(domainEvent);
        var (topic, type, payload) = domainEvent switch
        {
            AppointmentBooked e => (AppointmentsTopic, AppointmentBookedType, (object)new AppointmentBookedPayload(
                e.AppointmentId, e.PatientId, e.PractitionerId, e.SlotId, e.Start, e.End, e.Type, e.Mode, e.Reason, e.AlertId,
                e.InterventionId, e.OccurredAt)),
            AppointmentCancelled e => (AppointmentsTopic, AppointmentCancelledType, new AppointmentCancelledPayload(
                e.AppointmentId, e.PatientId, e.PractitionerId, e.SlotId, e.Type, e.Reason, e.CancelledBy, e.InterventionId,
                e.OccurredAt)),
            AppointmentRescheduled e => (AppointmentsTopic, AppointmentRescheduledType, new AppointmentRescheduledPayload(
                e.AppointmentId, e.PatientId, e.PractitionerId, e.SlotId, e.Start, e.End, e.PreviousPractitionerId, e.PreviousSlotId,
                e.PreviousStart, e.PreviousEnd, e.Type, e.Mode, e.Reason, e.RescheduledBy, e.InterventionId, e.OccurredAt)),
            AmbulanceDispatched e => (DispatchesTopic, AmbulanceDispatchedType, new AmbulanceDispatchedPayload(
                e.DispatchId, e.PatientId, e.AlertId, e.InterventionId, e.AmbulanceId, e.Priority, e.PickupAddress, e.Destination,
                e.EtaMinutes, e.OccurredAt)),
            AmbulanceCancelled e => (DispatchesTopic, AmbulanceCancelledType, new AmbulanceCancelledPayload(
                e.DispatchId, e.PatientId, e.InterventionId, e.AmbulanceId, e.Reason, e.OccurredAt)),
            _ => throw new NotSupportedException($"No outbox mapping for {domainEvent.GetType().Name}."),
        };

        var patientId = domainEvent.PatientId.ToString();
        return new OutboxMessage
        {
            Id = domainEvent.EventId,
            Topic = topic,
            MessageKey = patientId,
            Type = type,
            Source = Source,
            Subject = patientId,
            OccurredAt = domainEvent.OccurredAt,
            ContentType = "application/json",
            Payload = JsonSerializer.Serialize(payload, payload.GetType(), PortalJson.Options),
            TraceParent = CurrentTraceParent(),
            CorrelationId = domainEvent.CorrelationId.ToString(),
            CreatedAt = now,
        };
    }

    /// <summary>W3C <c>traceparent</c> of the current span, or a fresh unsampled context when there is none.</summary>
    public static string CurrentTraceParent()
    {
        var activity = Activity.Current;
        if (activity is { IdFormat: ActivityIdFormat.W3C })
        {
            var flags = activity.ActivityTraceFlags.HasFlag(ActivityTraceFlags.Recorded) ? "01" : "00";
            return $"00-{activity.TraceId.ToHexString()}-{activity.SpanId.ToHexString()}-{flags}";
        }

        return $"00-{ActivityTraceId.CreateRandom().ToHexString()}-{ActivitySpanId.CreateRandom().ToHexString()}-00";
    }

    private sealed record AppointmentBookedPayload(
        Guid AppointmentId,
        Guid PatientId,
        Guid PractitionerId,
        Guid SlotId,
        DateTime Start,
        DateTime End,
        AppointmentType Type,
        ConsultationMode Mode,
        string? Reason,
        Guid? AlertId,
        Guid? InterventionId,
        DateTime BookedAt);

    private sealed record AppointmentCancelledPayload(
        Guid AppointmentId,
        Guid PatientId,
        Guid PractitionerId,
        Guid SlotId,
        AppointmentType Type,
        string? Reason,
        string? CancelledBy,
        Guid? InterventionId,
        DateTime CancelledAt);

    private sealed record AppointmentRescheduledPayload(
        Guid AppointmentId,
        Guid PatientId,
        Guid PractitionerId,
        Guid SlotId,
        DateTime Start,
        DateTime End,
        Guid PreviousPractitionerId,
        Guid PreviousSlotId,
        DateTime PreviousStart,
        DateTime PreviousEnd,
        AppointmentType Type,
        ConsultationMode Mode,
        string? Reason,
        string? RescheduledBy,
        Guid? InterventionId,
        DateTime RescheduledAt);

    private sealed record AmbulanceDispatchedPayload(
        Guid DispatchId,
        Guid PatientId,
        Guid AlertId,
        Guid InterventionId,
        string AmbulanceId,
        DispatchPriority Priority,
        Address PickupAddress,
        string? Destination,
        int EtaMinutes,
        DateTime DispatchedAt);

    private sealed record AmbulanceCancelledPayload(
        Guid DispatchId,
        Guid PatientId,
        Guid InterventionId,
        string AmbulanceId,
        string Reason,
        DateTime CancelledAt);
}
