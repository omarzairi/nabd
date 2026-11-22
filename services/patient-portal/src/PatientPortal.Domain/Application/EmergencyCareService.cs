using PatientPortal.Domain.Common;
using PatientPortal.Domain.Emergency;
using PatientPortal.Domain.Patients;
using PatientPortal.Domain.Practitioners;
using PatientPortal.Domain.Scheduling;

namespace PatientPortal.Domain.Application;

/// <summary>Tunables of the emergency use cases.</summary>
public sealed class EmergencyOptions
{
    /// <summary>Only slots starting within this window are considered for an emergency teleconsultation.</summary>
    public int SlotSearchWindowMinutes { get; set; } = 60;

    /// <summary>Destination of every ambulance (seed <c>defaultDestination</c>).</summary>
    public string DefaultDestination { get; set; } = "Hôpital Nabd — Urgences";
}

/// <summary>Command of <c>bookEmergencyAppointment</c>.</summary>
public sealed record EmergencyAppointmentCommand(
    Guid PatientId,
    Guid AlertId,
    Guid InterventionId,
    Guid? PractitionerId,
    Specialty? Specialty,
    ConsultationMode? Mode,
    string Reason);

/// <summary>Command of <c>dispatchAmbulance</c>.</summary>
public sealed record AmbulanceDispatchCommand(
    Guid PatientId,
    Guid AlertId,
    Guid InterventionId,
    DispatchPriority Priority,
    string Reason,
    Address? PickupAddress);

/// <summary>
/// Emergency use cases called by the care orchestrator (saga steps <c>EMERGENCY_APPOINTMENT</c> and
/// <c>AMBULANCE_DISPATCH</c>, with their compensations).
/// </summary>
public sealed class EmergencyCareService(IPortalUnitOfWork unitOfWork, IIdGenerator ids, TimeProvider clock, EmergencyOptions options)
{
    private const int MaxAttempts = 5;

    /// <summary>
    /// Books the first free slot (emergency-reserved included) of the chosen practitioner(s) starting within the search
    /// window; when there is none, creates an emergency slot on the fly: an emergency is never refused for lack of a slot.
    /// </summary>
    public async Task<Appointment> BookEmergencyAppointmentAsync(EmergencyAppointmentCommand command, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(command);
        var mode = command.Mode ?? ConsultationMode.Teleconsultation;
        for (var attempt = 1; ; attempt++)
        {
            var patient = await unitOfWork.FindPatientAsync(command.PatientId, cancellationToken)
                ?? throw PortalReadService.PatientNotFound(command.PatientId);
            var practitioners = await ChoosePractitionersAsync(command, patient, mode, cancellationToken);
            var now = clock.UtcNow();
            var candidates = await unitOfWork.FindFreeSlotsAsync(
                [.. practitioners.Select(p => p.Id)], mode, now, now.AddMinutes(options.SlotSearchWindowMinutes), cancellationToken);

            // After a lost race the data is re-read: the slot taken by the other transaction is no longer a candidate.
            var slot = candidates.Count > 0 ? candidates[0] : null;
            if (slot is null)
            {
                slot = Slot.CreateEmergencyOnTheFly(ids.NewId(), practitioners[0].Id, mode, now);
                unitOfWork.Add(slot);
            }

            var appointment = Appointment.BookEmergency(
                ids.NewId(), ids.NewId(), patient.Id, slot, command.Reason, command.AlertId, command.InterventionId, now);
            unitOfWork.Add(appointment);
            try
            {
                await unitOfWork.CommitAsync(cancellationToken);
                return appointment;
            }
            catch (ConcurrencyConflictException) when (attempt < MaxAttempts)
            {
                unitOfWork.Discard();
            }
        }
    }

    /// <summary>Sends the best available ambulance to the pickup address (request address, else the patient's).</summary>
    public async Task<AmbulanceDispatch> DispatchAsync(AmbulanceDispatchCommand command, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(command);
        for (var attempt = 1; ; attempt++)
        {
            var patient = await unitOfWork.FindPatientAsync(command.PatientId, cancellationToken)
                ?? throw PortalReadService.PatientNotFound(command.PatientId);
            // The request is valid; the patient's current state (no address on file) is what prevents the dispatch.
            var pickup = command.PickupAddress ?? patient.Contact.Address
                ?? throw new BusinessRuleException(
                    DomainErrorCodes.PickupAddressUnknown,
                    "Aucune adresse n'est enregistrée pour ce patient : précisez pickupAddress.");

            var ambulance = FleetPolicy.Select(await unitOfWork.ListAmbulancesAsync(cancellationToken), pickup)
                ?? throw new BusinessRuleException(DomainErrorCodes.NoAmbulanceAvailable, "Toutes les ambulances sont actuellement engagées.");

            var dispatch = AmbulanceDispatch.Create(
                ids.NewId(), ids.NewId(), patient.Id, command.AlertId, command.InterventionId, ambulance, command.Priority,
                command.Reason, pickup, options.DefaultDestination, clock.UtcNow());
            unitOfWork.Add(dispatch);
            try
            {
                await unitOfWork.CommitAsync(cancellationToken);
                return dispatch;
            }
            catch (ConcurrencyConflictException) when (attempt < MaxAttempts)
            {
                // Another dispatch engaged the same ambulance first: choose again on fresh data.
                unitOfWork.Discard();
            }
        }
    }

    /// <summary>Compensation: cancels the dispatch and frees the ambulance (idempotent state transition).</summary>
    public async Task<AmbulanceDispatch> CancelDispatchAsync(Guid dispatchId, string reason, CancellationToken cancellationToken)
    {
        for (var attempt = 1; ; attempt++)
        {
            var dispatch = await unitOfWork.FindDispatchAsync(dispatchId, cancellationToken)
                ?? throw new NotFoundException("envoi d'ambulance", dispatchId.ToString());
            var ambulance = await unitOfWork.FindAmbulanceAsync(dispatch.AmbulanceId, cancellationToken)
                ?? throw new InvalidOperationException($"Ambulance {dispatch.AmbulanceId} of dispatch {dispatchId} is missing.");
            if (!dispatch.Cancel(ambulance, reason, ids.NewId(), clock.UtcNow()))
            {
                return dispatch;
            }

            try
            {
                await unitOfWork.CommitAsync(cancellationToken);
                return dispatch;
            }
            catch (ConcurrencyConflictException) when (attempt < MaxAttempts)
            {
                unitOfWork.Discard();
            }
        }
    }

    /// <summary>
    /// Practitioner choice: explicit <c>practitionerId</c>, else the requested specialty, else the attending
    /// practitioner, else any physician offering the requested mode.
    /// </summary>
    private async Task<IReadOnlyList<Practitioner>> ChoosePractitionersAsync(
        EmergencyAppointmentCommand command, Patient patient, ConsultationMode mode, CancellationToken cancellationToken)
    {
        if (command.PractitionerId is { } practitionerId)
        {
            var requested = await unitOfWork.FindPractitionerAsync(practitionerId, cancellationToken)
                ?? throw new NotFoundException("praticien", practitionerId.ToString());
            return [requested];
        }

        bool Offers(Practitioner p) => mode == ConsultationMode.InPerson || p.AcceptsTeleconsultation;

        if (command.Specialty is { } specialty)
        {
            var specialists = (await unitOfWork.FindPractitionersAsync(specialty, cancellationToken)).Where(Offers).ToList();
            if (specialists.Count > 0)
            {
                return specialists;
            }
        }

        if (patient.AttendingPractitionerId is { } attendingId
            && await unitOfWork.FindPractitionerAsync(attendingId, cancellationToken) is { } attending
            && Offers(attending))
        {
            return [attending];
        }

        var physicians = (await unitOfWork.FindPractitionersAsync(null, cancellationToken))
            .Where(p => p.Role == PractitionerRole.Physician && Offers(p))
            .ToList();
        return physicians.Count > 0
            ? physicians
            : throw new InvalidOperationException("No practitioner can take an emergency teleconsultation.");
    }
}
