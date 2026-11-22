using PatientPortal.Domain.Patients;

namespace PatientPortal.Domain.Emergency;

/// <summary>Domain service choosing which available ambulance to send to a pickup address.</summary>
public static class FleetPolicy
{
    /// <summary>
    /// Prefers an ambulance stationed in the pickup governorate or city, then the shortest default ETA, then the id
    /// (deterministic). Returns <c>null</c> when the whole fleet is engaged.
    /// </summary>
    public static Ambulance? Select(IEnumerable<Ambulance> fleet, Address pickup)
    {
        ArgumentNullException.ThrowIfNull(fleet);
        ArgumentNullException.ThrowIfNull(pickup);
        return fleet
            .Where(a => a.IsAvailable)
            .OrderBy(a => IsLocal(a, pickup) ? 0 : 1)
            .ThenBy(a => a.DefaultEtaMinutes)
            .ThenBy(a => a.Id, StringComparer.Ordinal)
            .FirstOrDefault();
    }

    private static bool IsLocal(Ambulance ambulance, Address pickup) =>
        string.Equals(ambulance.Base, pickup.Governorate, StringComparison.OrdinalIgnoreCase)
        || string.Equals(ambulance.Base, pickup.City, StringComparison.OrdinalIgnoreCase);
}
