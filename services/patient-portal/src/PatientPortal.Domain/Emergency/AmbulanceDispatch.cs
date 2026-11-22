using PatientPortal.Domain.Common;
using PatientPortal.Domain.Events;
using PatientPortal.Domain.Patients;

namespace PatientPortal.Domain.Emergency;

/// <summary>Ambulance dispatch (contract <c>AmbulanceDispatch</c>, FHIR <c>ServiceRequest</c>).</summary>
public sealed class AmbulanceDispatch : AggregateRoot
{
    private AmbulanceDispatch()
    {
        AmbulanceId = Reason = PickupLine = PickupCity = string.Empty;
    }

    public Guid Id { get; private set; }

    public Guid PatientId { get; private set; }

    public Guid AlertId { get; private set; }

    public Guid InterventionId { get; private set; }

    public string AmbulanceId { get; private set; }

    public DispatchStatus Status { get; private set; }

    public DispatchPriority Priority { get; private set; }

    public string Reason { get; private set; }

    public string PickupLine { get; private set; }

    public string PickupCity { get; private set; }

    public string? PickupPostalCode { get; private set; }

    public string? PickupGovernorate { get; private set; }

    public string? Destination { get; private set; }

    public int EtaMinutes { get; private set; }

    public DateTime DispatchedAt { get; private set; }

    public DateTime? ArrivedAt { get; private set; }

    public DateTime? CompletedAt { get; private set; }

    public DateTime? CancelledAt { get; private set; }

    public string? CancellationReason { get; private set; }

    public Address PickupAddress => new(PickupLine, PickupCity, PickupPostalCode, PickupGovernorate);

    /// <summary>Engages <paramref name="ambulance"/> and raises <see cref="AmbulanceDispatched"/>.</summary>
    public static AmbulanceDispatch Create(
        Guid id,
        Guid eventId,
        Guid patientId,
        Guid alertId,
        Guid interventionId,
        Ambulance ambulance,
        DispatchPriority priority,
        string reason,
        Address pickupAddress,
        string? destination,
        DateTime now)
    {
        ArgumentNullException.ThrowIfNull(ambulance);
        ArgumentNullException.ThrowIfNull(pickupAddress);
        ambulance.Engage();
        var dispatch = new AmbulanceDispatch
        {
            Id = id,
            PatientId = patientId,
            AlertId = alertId,
            InterventionId = interventionId,
            AmbulanceId = ambulance.Id,
            Status = DispatchStatus.Dispatched,
            Priority = priority,
            Reason = reason,
            PickupLine = pickupAddress.Line,
            PickupCity = pickupAddress.City,
            PickupPostalCode = pickupAddress.PostalCode,
            PickupGovernorate = pickupAddress.Governorate,
            Destination = destination,
            EtaMinutes = ambulance.DefaultEtaMinutes,
            DispatchedAt = now,
        };

        // Alert chain: correlationid = alertId (AsyncAPI).
        dispatch.Raise(new AmbulanceDispatched(
            eventId, now, alertId, id, patientId, alertId, interventionId, ambulance.Id, priority, pickupAddress, destination, dispatch.EtaMinutes));
        return dispatch;
    }

    /// <summary>
    /// Cancels the dispatch and releases the ambulance (saga compensation). Natural idempotence: returns <c>false</c>
    /// without raising anything when already cancelled; a completed mission cannot be cancelled.
    /// </summary>
    public bool Cancel(Ambulance ambulance, string reason, Guid eventId, DateTime now)
    {
        EnsureOwnAmbulance(ambulance);
        if (Status == DispatchStatus.Cancelled)
        {
            return false;
        }

        if (Status == DispatchStatus.Completed)
        {
            throw new BusinessRuleException(
                DomainErrorCodes.DispatchNotCancellable, $"L'envoi {Id} est terminé et ne peut plus être annulé.");
        }

        Status = DispatchStatus.Cancelled;
        CancelledAt = now;
        CancellationReason = reason;
        ambulance.Release();
        BumpVersion();
        Raise(new AmbulanceCancelled(eventId, now, AlertId, Id, PatientId, InterventionId, AmbulanceId, reason));
        return true;
    }

    /// <summary>The crew reached the pickup address.</summary>
    public void MarkArrived(DateTime now)
    {
        if (Status != DispatchStatus.Dispatched)
        {
            return;
        }

        Status = DispatchStatus.Arrived;
        ArrivedAt = now;
        BumpVersion();
    }

    /// <summary>Mission over: the ambulance becomes available again.</summary>
    public void Complete(Ambulance ambulance, DateTime now)
    {
        EnsureOwnAmbulance(ambulance);
        if (Status is DispatchStatus.Completed or DispatchStatus.Cancelled)
        {
            return;
        }

        Status = DispatchStatus.Completed;
        CompletedAt = now;
        ambulance.Release();
        BumpVersion();
    }

    private void EnsureOwnAmbulance(Ambulance ambulance)
    {
        ArgumentNullException.ThrowIfNull(ambulance);
        if (ambulance.Id != AmbulanceId)
        {
            throw new ArgumentException($"Ambulance {ambulance.Id} is not assigned to dispatch {Id}.", nameof(ambulance));
        }
    }
}
