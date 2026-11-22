using PatientPortal.Domain.Emergency;
using PatientPortal.Domain.Patients;
using PatientPortal.Domain.Scheduling;

namespace PatientPortal.Domain.Events;

/// <summary>
/// A fact recorded by an aggregate. Written to the transactional outbox in the same transaction as the aggregate
/// change, then published as a CloudEvent (contracts/asyncapi/nabd-events.v1.yaml).
/// </summary>
public interface IDomainEvent
{
    /// <summary>Unique event id, becomes the CloudEvents <c>ce_id</c> (consumer deduplication key).</summary>
    Guid EventId { get; }

    /// <summary>When the fact happened (UTC), becomes <c>ce_time</c>.</summary>
    DateTime OccurredAt { get; }

    /// <summary>Patient concerned: Kafka partition key and <c>ce_subject</c>.</summary>
    Guid PatientId { get; }

    /// <summary>Business correlation id (<c>correlationid</c> header): alertId for an alert chain, else the root event id.</summary>
    Guid CorrelationId { get; }
}

/// <summary><c>tn.nabd.portal.appointment.booked.v1</c>.</summary>
public sealed record AppointmentBooked(
    Guid EventId,
    DateTime OccurredAt,
    Guid CorrelationId,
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
    Guid? InterventionId) : IDomainEvent;

/// <summary><c>tn.nabd.portal.appointment.rescheduled.v1</c> (ruling R20): the appointment moved to another slot.</summary>
public sealed record AppointmentRescheduled(
    Guid EventId,
    DateTime OccurredAt,
    Guid CorrelationId,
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
    Guid? InterventionId) : IDomainEvent;

/// <summary><c>tn.nabd.portal.appointment.cancelled.v1</c>.</summary>
public sealed record AppointmentCancelled(
    Guid EventId,
    DateTime OccurredAt,
    Guid CorrelationId,
    Guid AppointmentId,
    Guid PatientId,
    Guid PractitionerId,
    Guid SlotId,
    AppointmentType Type,
    string? Reason,
    string? CancelledBy,
    Guid? InterventionId) : IDomainEvent;

/// <summary><c>tn.nabd.portal.ambulance.dispatched.v1</c>.</summary>
public sealed record AmbulanceDispatched(
    Guid EventId,
    DateTime OccurredAt,
    Guid CorrelationId,
    Guid DispatchId,
    Guid PatientId,
    Guid AlertId,
    Guid InterventionId,
    string AmbulanceId,
    DispatchPriority Priority,
    Address PickupAddress,
    string? Destination,
    int EtaMinutes) : IDomainEvent;

/// <summary><c>tn.nabd.portal.ambulance.cancelled.v1</c>.</summary>
public sealed record AmbulanceCancelled(
    Guid EventId,
    DateTime OccurredAt,
    Guid CorrelationId,
    Guid DispatchId,
    Guid PatientId,
    Guid InterventionId,
    string AmbulanceId,
    string Reason) : IDomainEvent;
