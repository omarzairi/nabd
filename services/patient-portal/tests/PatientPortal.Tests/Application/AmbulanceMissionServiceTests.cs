using Microsoft.EntityFrameworkCore;
using PatientPortal.Domain.Application;
using PatientPortal.Domain.Emergency;
using PatientPortal.Infrastructure.Persistence;
using PatientPortal.Tests.Support;

namespace PatientPortal.Tests.Application;

public sealed class AmbulanceMissionServiceTests
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Missions_arrive_after_the_eta_then_complete_and_free_the_ambulance()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        Guid dispatchId;
        await using (var db = database.CreateContext())
        {
            var emergency = new EmergencyCareService(new EfPortalUnitOfWork(db), new UuidV7Generator(database.Clock), database.Clock, new EmergencyOptions());
            var alertId = Guid.CreateVersion7();
            dispatchId = (await emergency.DispatchAsync(new AmbulanceDispatchCommand(SeedIds.Ahmed, alertId, alertId, DispatchPriority.P1, "Infarctus", null), Ct)).Id;
        }

        async Task<(DispatchStatus, AmbulanceStatus)> AdvanceAsync(TimeSpan by)
        {
            database.Clock.Advance(by);
            await using var db = database.CreateContext();
            await new AmbulanceMissionService(new EfPortalUnitOfWork(db), database.Clock, new AmbulanceMissionOptions { OnSceneMinutes = 20 }).AdvanceAsync(Ct);
            await using var verify = database.CreateContext();
            return ((await verify.AmbulanceDispatches.SingleAsync(d => d.Id == dispatchId, Ct)).Status, (await verify.Ambulances.SingleAsync(a => a.Id == "AMB-01", Ct)).Status);
        }

        Assert.Equal((DispatchStatus.Dispatched, AmbulanceStatus.Engaged), await AdvanceAsync(TimeSpan.FromMinutes(7)));
        Assert.Equal((DispatchStatus.Arrived, AmbulanceStatus.Engaged), await AdvanceAsync(TimeSpan.FromMinutes(2)));
        Assert.Equal((DispatchStatus.Completed, AmbulanceStatus.Available), await AdvanceAsync(TimeSpan.FromMinutes(20)));
    }
}
