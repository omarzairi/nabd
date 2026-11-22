using PatientPortal.Domain.Common;

namespace PatientPortal.Domain.Emergency;

#pragma warning disable CA1716 // "Base" is the business term of the seed data (station of the ambulance).

/// <summary>Ambulance of the fleet (seed <c>ambulances</c>). Versioned: two dispatches cannot engage it concurrently.</summary>
public sealed class Ambulance : AggregateRoot
{
    public Ambulance(string id, string label, string @base, int defaultEtaMinutes)
    {
        Id = id;
        Label = label;
        Base = @base;
        DefaultEtaMinutes = defaultEtaMinutes;
        Status = AmbulanceStatus.Available;
    }

    public string Id { get; private set; }

    public string Label { get; private set; }

    /// <summary>City where the ambulance is stationed.</summary>
    public string Base { get; private set; }

    public int DefaultEtaMinutes { get; private set; }

    public AmbulanceStatus Status { get; private set; }

    public bool IsAvailable => Status == AmbulanceStatus.Available;

    public void Engage()
    {
        if (!IsAvailable)
        {
            throw new BusinessRuleException(DomainErrorCodes.NoAmbulanceAvailable, $"L'ambulance {Id} est déjà engagée.");
        }

        Status = AmbulanceStatus.Engaged;
        BumpVersion();
    }

    public void Release()
    {
        if (IsAvailable)
        {
            return;
        }

        Status = AmbulanceStatus.Available;
        BumpVersion();
    }
}
