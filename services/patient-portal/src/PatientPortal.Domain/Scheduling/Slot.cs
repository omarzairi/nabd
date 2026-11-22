using PatientPortal.Domain.Common;

namespace PatientPortal.Domain.Scheduling;

/// <summary>
/// Time slot of a practitioner (contract <c>Slot</c>, FHIR <c>Slot</c>). The aggregate that guards against double
/// booking: its <see cref="AggregateRoot.Version"/> is a concurrency token, so two transactions booking the same slot
/// cannot both commit.
/// </summary>
public sealed class Slot : AggregateRoot
{
    /// <summary>Duration of a slot created on the fly for an emergency.</summary>
    public const int EmergencyDurationMinutes = 15;

    private Slot()
    {
    }

    public Guid Id { get; private set; }

    public Guid PractitionerId { get; private set; }

    public DateTime Start { get; private set; }

    public DateTime End { get; private set; }

    public SlotStatus Status { get; private set; }

    public ConsultationMode Mode { get; private set; }

    /// <summary>Reserved for emergencies: bookable only through <c>POST /emergency/appointments</c>.</summary>
    public bool EmergencyReserved { get; private set; }

    public static Slot Create(
        Guid id,
        Guid practitionerId,
        DateTime start,
        int durationMinutes,
        ConsultationMode mode,
        bool emergencyReserved,
        SlotStatus status = SlotStatus.Free)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(durationMinutes);
        return new Slot
        {
            Id = id,
            PractitionerId = practitionerId,
            Start = start,
            End = start.AddMinutes(durationMinutes),
            Mode = mode,
            EmergencyReserved = emergencyReserved,
            Status = status,
        };
    }

    /// <summary>
    /// Creates an emergency slot starting at the next whole minute: an emergency is never refused for lack of a slot
    /// (contract, <c>bookEmergencyAppointment</c>).
    /// </summary>
    public static Slot CreateEmergencyOnTheFly(Guid id, Guid practitionerId, ConsultationMode mode, DateTime now)
    {
        var nextMinute = new DateTime(now.Ticks - (now.Ticks % TimeSpan.TicksPerMinute), DateTimeKind.Utc).AddMinutes(1);
        return Create(id, practitionerId, nextMinute, EmergencyDurationMinutes, mode, emergencyReserved: true);
    }

    /// <summary>Routine booking: the slot must be free, not reserved for emergencies, and in the future.</summary>
    internal void BookForRoutine(DateTime now)
    {
        if (Status != SlotStatus.Free || EmergencyReserved || Start <= now)
        {
            throw Unavailable();
        }

        Book();
    }

    /// <summary>Emergency booking: any free slot that has not ended yet, reserved ones included.</summary>
    internal void BookForEmergency(DateTime now)
    {
        if (Status != SlotStatus.Free || End <= now)
        {
            throw Unavailable();
        }

        Book();
    }

    /// <summary>Frees the slot (cancellation or rescheduling of its appointment).</summary>
    internal void Release()
    {
        if (Status != SlotStatus.Booked)
        {
            return;
        }

        Status = SlotStatus.Free;
        BumpVersion();
    }

    private void Book()
    {
        Status = SlotStatus.Booked;
        BumpVersion();
    }

    private BusinessRuleException Unavailable() =>
        new(DomainErrorCodes.SlotUnavailable, $"Le créneau {Id} n'est plus libre.");
}
