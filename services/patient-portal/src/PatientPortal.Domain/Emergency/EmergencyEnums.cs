namespace PatientPortal.Domain.Emergency;

/// <summary><c>P1</c>: life-threatening; <c>P2</c>: relative emergency (contract <c>DispatchPriority</c>).</summary>
public enum DispatchPriority
{
    P1,
    P2,
}

/// <summary>Ambulance dispatch state (contract <c>DispatchStatus</c>).</summary>
public enum DispatchStatus
{
    Dispatched,
    Arrived,
    Completed,
    Cancelled,
}

/// <summary>Availability of an ambulance of the fleet.</summary>
public enum AmbulanceStatus
{
    Available,
    Engaged,
}
