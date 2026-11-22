using PatientPortal.Domain.Common;
using PatientPortal.Domain.Events;

namespace PatientPortal.Domain.Scheduling;

/// <summary>Appointment (contract <c>Appointment</c>, FHIR <c>Appointment</c>).</summary>
public sealed class Appointment : AggregateRoot
{
    private Appointment()
    {
    }

    public Guid Id { get; private set; }

    public Guid PatientId { get; private set; }

    public Guid PractitionerId { get; private set; }

    public Guid SlotId { get; private set; }

    public DateTime Start { get; private set; }

    public DateTime End { get; private set; }

    public AppointmentStatus Status { get; private set; }

    public AppointmentType Type { get; private set; }

    public ConsultationMode Mode { get; private set; }

    public string? Reason { get; private set; }

    public Guid? AlertId { get; private set; }

    public Guid? InterventionId { get; private set; }

    public DateTime CreatedAt { get; private set; }

    public DateTime UpdatedAt { get; private set; }

    public DateTime? CancelledAt { get; private set; }

    public string? CancellationReason { get; private set; }

    /// <summary><c>correlationid</c> of the booking event, copied into derived events (AsyncAPI rules).</summary>
    public Guid? CorrelationId { get; private set; }

    /// <summary>Books a free slot for a patient (<c>bookAppointment</c>). Raises <see cref="AppointmentBooked"/>.</summary>
    public static Appointment BookRoutine(
        Guid id, Guid eventId, Guid patientId, Slot slot, string reason, ConsultationMode? mode, DateTime now)
    {
        ArgumentNullException.ThrowIfNull(slot);
        EnsureModeMatches(slot, mode ?? slot.Mode);
        slot.BookForRoutine(now);

        // Root event of a new chain: correlationid = ce_id (AsyncAPI).
        var appointment = New(id, patientId, slot, AppointmentType.Routine, reason, alertId: null, interventionId: null, correlationId: eventId, now);
        appointment.RaiseBooked(eventId);
        return appointment;
    }

    /// <summary>Books an emergency teleconsultation for the orchestrator (<c>bookEmergencyAppointment</c>).</summary>
    public static Appointment BookEmergency(
        Guid id, Guid eventId, Guid patientId, Slot slot, string reason, Guid alertId, Guid interventionId, DateTime now)
    {
        ArgumentNullException.ThrowIfNull(slot);
        slot.BookForEmergency(now);

        // Alert chain: correlationid = alertId (AsyncAPI).
        var appointment = New(id, patientId, slot, AppointmentType.Emergency, reason, alertId, interventionId, correlationId: alertId, now);
        appointment.RaiseBooked(eventId);
        return appointment;
    }

    /// <summary>Rebuilds an appointment from reference data (seed): no event is raised.</summary>
    public static Appointment Restore(
        Guid id, Guid patientId, Slot slot, AppointmentStatus status, AppointmentType type, string? reason, DateTime createdAt)
    {
        ArgumentNullException.ThrowIfNull(slot);
        return new Appointment
        {
            Id = id,
            PatientId = patientId,
            PractitionerId = slot.PractitionerId,
            SlotId = slot.Id,
            Start = slot.Start,
            End = slot.End,
            Status = status,
            Type = type,
            Mode = slot.Mode,
            Reason = reason,
            CreatedAt = createdAt,
            UpdatedAt = createdAt,
        };
    }

    /// <summary>
    /// Replaces the modifiable fields (<c>updateAppointment</c>). Moving to another slot frees the current one and
    /// books the new one in the same unit of work, and raises <see cref="AppointmentRescheduled"/> (ruling R20); a
    /// change of reason or mode on the same slot raises nothing.
    /// </summary>
    public void Reschedule(
        Slot currentSlot, Slot newSlot, string reason, ConsultationMode mode, string? rescheduledBy, Guid eventId, DateTime now)
    {
        EnsureOwnSlot(currentSlot);
        ArgumentNullException.ThrowIfNull(newSlot);
        if (Status != AppointmentStatus.Booked)
        {
            throw new BusinessRuleException(
                DomainErrorCodes.AppointmentNotModifiable,
                $"Le rendez-vous {Id} est {(Status == AppointmentStatus.Cancelled ? "annulé" : "terminé")} et n'est plus modifiable.");
        }

        EnsureModeMatches(newSlot, mode);
        var moved = newSlot.Id != SlotId;
        var (previousPractitionerId, previousSlotId, previousStart, previousEnd) = (PractitionerId, SlotId, Start, End);
        if (moved)
        {
            if (Type == AppointmentType.Emergency)
            {
                newSlot.BookForEmergency(now);
            }
            else
            {
                newSlot.BookForRoutine(now);
            }

            currentSlot.Release();
            SlotId = newSlot.Id;
            PractitionerId = newSlot.PractitionerId;
            Start = newSlot.Start;
            End = newSlot.End;
        }

        Mode = mode;
        Reason = reason;
        UpdatedAt = now;
        BumpVersion();

        if (moved)
        {
            // Derived event: copies the booking correlationid (a seeded appointment has none: the move is a root).
            Raise(new AppointmentRescheduled(
                eventId, now, CorrelationId ?? eventId, Id, PatientId, PractitionerId, SlotId, Start, End,
                previousPractitionerId, previousSlotId, previousStart, previousEnd, Type, Mode, Reason, rescheduledBy, InterventionId));
        }
    }

    /// <summary>
    /// Cancels the appointment and frees its slot (<c>cancelAppointment</c>, also the saga compensation).
    /// Idempotent: returns <c>false</c> and raises nothing when already cancelled.
    /// </summary>
    public bool Cancel(Slot slot, string? reason, string? cancelledBy, Guid eventId, DateTime now)
    {
        EnsureOwnSlot(slot);
        if (Status == AppointmentStatus.Cancelled)
        {
            return false;
        }

        if (Status == AppointmentStatus.Completed)
        {
            throw new BusinessRuleException(
                DomainErrorCodes.AppointmentNotCancellable, $"Le rendez-vous {Id} est terminé et ne peut plus être annulé.");
        }

        Status = AppointmentStatus.Cancelled;
        CancelledAt = now;
        CancellationReason = reason;
        UpdatedAt = now;
        slot.Release();
        BumpVersion();

        // Derived event: copies the booking correlationid (a seeded appointment has none: the cancellation is a root).
        Raise(new AppointmentCancelled(
            eventId, now, CorrelationId ?? eventId, Id, PatientId, PractitionerId, SlotId, Type, reason, cancelledBy, InterventionId));
        return true;
    }

    private static Appointment New(
        Guid id,
        Guid patientId,
        Slot slot,
        AppointmentType type,
        string reason,
        Guid? alertId,
        Guid? interventionId,
        Guid correlationId,
        DateTime now) => new()
        {
            Id = id,
            PatientId = patientId,
            PractitionerId = slot.PractitionerId,
            SlotId = slot.Id,
            Start = slot.Start,
            End = slot.End,
            Status = AppointmentStatus.Booked,
            Type = type,
            Mode = slot.Mode,
            Reason = reason,
            AlertId = alertId,
            InterventionId = interventionId,
            CorrelationId = correlationId,
            CreatedAt = now,
            UpdatedAt = now,
        };

    private static void EnsureModeMatches(Slot slot, ConsultationMode mode)
    {
        if (slot.Mode != mode)
        {
            throw new BusinessRuleException(
                DomainErrorCodes.SlotModeMismatch,
                $"Le créneau {slot.Id} est proposé en {Describe(slot.Mode)}, pas en {Describe(mode)}.");
        }
    }

    private static string Describe(ConsultationMode mode) =>
        mode == ConsultationMode.InPerson ? "présentiel" : "téléconsultation";

    private void EnsureOwnSlot(Slot slot)
    {
        ArgumentNullException.ThrowIfNull(slot);
        if (slot.Id != SlotId)
        {
            throw new ArgumentException($"Slot {slot.Id} is not the slot of appointment {Id}.", nameof(slot));
        }
    }

    private void RaiseBooked(Guid eventId) => Raise(new AppointmentBooked(
        eventId, CreatedAt, CorrelationId ?? eventId, Id, PatientId, PractitionerId, SlotId, Start, End, Type, Mode, Reason, AlertId, InterventionId));
}
