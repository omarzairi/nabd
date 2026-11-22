using PatientPortal.Domain.Emergency;

namespace PatientPortal.Domain.Application;

/// <summary>Tunables of the simulated ambulance missions (the demo fleet has no real crews reporting back).</summary>
public sealed class AmbulanceMissionOptions
{
    /// <summary>Advance missions automatically (<c>DISPATCHED → ARRIVED → COMPLETED</c>).</summary>
    public bool SimulateMissions { get; set; } = true;

    /// <summary>Time spent with the patient before the mission completes and the ambulance is free again.</summary>
    public int OnSceneMinutes { get; set; } = 20;

    public int TickSeconds { get; set; } = 30;
}

/// <summary>
/// Moves dispatches along their lifecycle as time passes: arrival after the ETA, completion after the time on scene.
/// Completion releases the ambulance, so the fictitious fleet of three never stays engaged forever.
/// </summary>
public sealed class AmbulanceMissionService(IPortalUnitOfWork unitOfWork, TimeProvider clock, AmbulanceMissionOptions options)
{
    /// <summary>Returns how many dispatches changed state.</summary>
    public async Task<int> AdvanceAsync(CancellationToken cancellationToken)
    {
        var now = clock.UtcNow();
        var changed = 0;
        foreach (var dispatch in await unitOfWork.FindOpenDispatchesAsync(cancellationToken))
        {
            var arrival = dispatch.DispatchedAt.AddMinutes(dispatch.EtaMinutes);
            if (dispatch.Status == DispatchStatus.Dispatched && now >= arrival)
            {
                dispatch.MarkArrived(arrival);
                changed++;
            }

            var completion = (dispatch.ArrivedAt ?? arrival).AddMinutes(options.OnSceneMinutes);
            if (dispatch.Status == DispatchStatus.Arrived && now >= completion
                && await unitOfWork.FindAmbulanceAsync(dispatch.AmbulanceId, cancellationToken) is { } ambulance)
            {
                dispatch.Complete(ambulance, completion);
                changed++;
            }
        }

        if (changed == 0)
        {
            return 0;
        }

        try
        {
            await unitOfWork.CommitAsync(cancellationToken);
            return changed;
        }
        catch (ConcurrencyConflictException)
        {
            // A cancellation won the race: the next tick works on fresh data.
            unitOfWork.Discard();
            return 0;
        }
    }
}
