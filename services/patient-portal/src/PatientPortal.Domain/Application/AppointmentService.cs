using PatientPortal.Domain.Common;
using PatientPortal.Domain.Scheduling;

namespace PatientPortal.Domain.Application;

/// <summary>Write use cases of routine appointments: book, update / move, cancel.</summary>
public sealed class AppointmentService(IPortalUnitOfWork unitOfWork, IIdGenerator ids, TimeProvider clock)
{
    /// <summary>
    /// <c>bookAppointment</c>. Double booking is prevented twice: the domain refuses a slot that is not free, and the
    /// database refuses the second of two concurrent commits (slot version + unique active appointment per slot).
    /// </summary>
    public async Task<Appointment> BookAsync(
        Actor actor, Guid patientId, Guid slotId, string reason, ConsultationMode? mode, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        actor.EnsureCanAccessPatient(patientId);
        _ = await unitOfWork.FindPatientAsync(patientId, cancellationToken) ?? throw PortalReadService.PatientNotFound(patientId);
        var slot = await unitOfWork.FindSlotAsync(slotId, cancellationToken) ?? throw SlotNotFound(slotId);

        var appointment = Appointment.BookRoutine(ids.NewId(), ids.NewId(), patientId, slot, reason, mode, clock.UtcNow());
        unitOfWork.Add(appointment);
        try
        {
            await unitOfWork.CommitAsync(cancellationToken);
        }
        catch (ConcurrencyConflictException ex)
        {
            throw SlotTaken(slotId, ex);
        }

        return appointment;
    }

    /// <summary><c>updateAppointment</c> (PUT): replaces slot, reason and mode under an <c>If-Match</c> precondition.</summary>
    public async Task<Appointment> UpdateAsync(
        Actor actor,
        Guid appointmentId,
        VersionPrecondition precondition,
        Guid slotId,
        string reason,
        ConsultationMode mode,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        ArgumentNullException.ThrowIfNull(precondition);
        var appointment = await unitOfWork.FindAppointmentAsync(appointmentId, cancellationToken) ?? throw AppointmentNotFound(appointmentId);
        actor.EnsureCanAccessPatient(appointment.PatientId);
        if (!precondition.Matches(appointment.Version))
        {
            throw new PreconditionFailedException();
        }

        var currentSlot = await unitOfWork.FindSlotAsync(appointment.SlotId, cancellationToken) ?? throw SlotNotFound(appointment.SlotId);
        var newSlot = slotId == currentSlot.Id
            ? currentSlot
            : await unitOfWork.FindSlotAsync(slotId, cancellationToken) ?? throw SlotNotFound(slotId);

        appointment.Reschedule(currentSlot, newSlot, reason, mode, actor.AuditName, ids.NewId(), clock.UtcNow());
        try
        {
            await unitOfWork.CommitAsync(cancellationToken);
        }
        catch (ConcurrencyConflictException ex) when (ex.Involves(nameof(Appointment)) && !ex.Involves(nameof(Slot)))
        {
            throw new PreconditionFailedException("Le rendez-vous a été modifié en parallèle ; relisez-le puis réessayez.", ex);
        }
        catch (ConcurrencyConflictException ex)
        {
            throw SlotTaken(slotId, ex);
        }

        return appointment;
    }

    /// <summary>
    /// <c>cancelAppointment</c>: idempotent (already cancelled → no change, no event); also the saga compensation of an
    /// emergency slot.
    /// </summary>
    public async Task CancelAsync(Actor actor, Guid appointmentId, string? reason, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        for (var attempt = 1; ; attempt++)
        {
            var appointment = await unitOfWork.FindAppointmentAsync(appointmentId, cancellationToken) ?? throw AppointmentNotFound(appointmentId);
            actor.EnsureCanAccessPatient(appointment.PatientId);
            var slot = await unitOfWork.FindSlotAsync(appointment.SlotId, cancellationToken) ?? throw SlotNotFound(appointment.SlotId);
            if (!appointment.Cancel(slot, reason, actor.AuditName, ids.NewId(), clock.UtcNow()))
            {
                return;
            }

            try
            {
                await unitOfWork.CommitAsync(cancellationToken);
                return;
            }
            catch (ConcurrencyConflictException) when (attempt < 3)
            {
                // A concurrent change (e.g. the same cancellation retried by the orchestrator): re-read and decide again.
                unitOfWork.Discard();
            }
        }
    }

    internal static NotFoundException SlotNotFound(Guid slotId) => new("créneau", slotId.ToString());

    internal static NotFoundException AppointmentNotFound(Guid appointmentId) => new("rendez-vous", appointmentId.ToString());

    private static BusinessRuleException SlotTaken(Guid slotId, Exception inner) =>
        new(DomainErrorCodes.SlotUnavailable, $"Le créneau {slotId} n'est plus libre.", inner);
}
