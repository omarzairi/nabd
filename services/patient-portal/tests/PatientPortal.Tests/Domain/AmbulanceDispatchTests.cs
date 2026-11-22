using PatientPortal.Domain.Common;
using PatientPortal.Domain.Emergency;
using PatientPortal.Domain.Events;
using PatientPortal.Domain.Patients;

namespace PatientPortal.Tests.Domain;

public sealed class AmbulanceDispatchTests
{
    private static readonly DateTime Now = new(2026, 11, 17, 10, 20, 42, DateTimeKind.Utc);
    private static readonly Address Tunis = new("12 rue de la Liberté", "Tunis", "1002", "Tunis");

    private static AmbulanceDispatch Dispatch(Ambulance ambulance, Guid alertId) =>
        AmbulanceDispatch.Create(Guid.CreateVersion7(), Guid.CreateVersion7(), Guid.CreateVersion7(), alertId, alertId, ambulance,
            DispatchPriority.P1, "Suspicion d'événement cardiaque", Tunis, "Hôpital Nabd — Urgences", Now);

    [Fact]
    public void Dispatch_engages_the_ambulance_and_raises_ambulance_dispatched_correlated_with_the_alert()
    {
        var ambulance = new Ambulance("AMB-01", "Ambulance médicalisée 1", "Tunis", 8);
        var alertId = Guid.CreateVersion7();

        var dispatch = Dispatch(ambulance, alertId);

        Assert.Equal(AmbulanceStatus.Engaged, ambulance.Status);
        Assert.Equal(DispatchStatus.Dispatched, dispatch.Status);
        Assert.Equal(8, dispatch.EtaMinutes);
        Assert.Equal("AMB-01", dispatch.AmbulanceId);
        Assert.Equal(Tunis, dispatch.PickupAddress);
        var evt = Assert.IsType<AmbulanceDispatched>(Assert.Single(dispatch.DomainEvents));
        Assert.Equal(alertId, evt.CorrelationId);
    }

    [Fact]
    public void An_engaged_ambulance_cannot_be_dispatched_again()
    {
        var ambulance = new Ambulance("AMB-01", "Ambulance médicalisée 1", "Tunis", 8);
        Dispatch(ambulance, Guid.CreateVersion7());

        var error = Assert.Throws<BusinessRuleException>(() => Dispatch(ambulance, Guid.CreateVersion7()));

        Assert.Equal(DomainErrorCodes.NoAmbulanceAvailable, error.Code);
    }

    [Fact]
    public void Cancelling_releases_the_ambulance_once_and_is_idempotent()
    {
        var ambulance = new Ambulance("AMB-01", "Ambulance médicalisée 1", "Tunis", 8);
        var dispatch = Dispatch(ambulance, Guid.CreateVersion7());
        dispatch.ClearDomainEvents();

        var first = dispatch.Cancel(ambulance, "Fausse alerte", Guid.CreateVersion7(), Now.AddMinutes(3));
        var firstEvents = dispatch.DomainEvents.ToList();
        dispatch.ClearDomainEvents();
        var second = dispatch.Cancel(ambulance, "Fausse alerte", Guid.CreateVersion7(), Now.AddMinutes(4));

        Assert.True(first);
        Assert.False(second);
        Assert.Equal(DispatchStatus.Cancelled, dispatch.Status);
        Assert.Equal(Now.AddMinutes(3), dispatch.CancelledAt);
        Assert.Equal("Fausse alerte", dispatch.CancellationReason);
        Assert.Equal(AmbulanceStatus.Available, ambulance.Status);
        Assert.IsType<AmbulanceCancelled>(Assert.Single(firstEvents));
        Assert.Empty(dispatch.DomainEvents);
    }

    [Fact]
    public void A_completed_dispatch_cannot_be_cancelled()
    {
        var ambulance = new Ambulance("AMB-01", "Ambulance médicalisée 1", "Tunis", 8);
        var dispatch = Dispatch(ambulance, Guid.CreateVersion7());
        dispatch.MarkArrived(Now.AddMinutes(8));
        dispatch.Complete(ambulance, Now.AddMinutes(30));

        var error = Assert.Throws<BusinessRuleException>(() => dispatch.Cancel(ambulance, "Trop tard", Guid.CreateVersion7(), Now.AddMinutes(31)));

        Assert.Equal(DomainErrorCodes.DispatchNotCancellable, error.Code);
        Assert.Equal(AmbulanceStatus.Available, ambulance.Status);
    }

    [Fact]
    public void Fleet_policy_prefers_an_ambulance_based_in_the_pickup_governorate()
    {
        var fleet = new[]
        {
            new Ambulance("AMB-01", "Ambulance médicalisée 1", "Tunis", 8),
            new Ambulance("AMB-02", "Ambulance médicalisée 2", "Ariana", 11),
            new Ambulance("AMB-03", "Ambulance médicalisée 3", "Sousse", 14),
        };

        var chosen = FleetPolicy.Select(fleet, new Address("5 avenue Habib Bourguiba", "Ariana", "2080", "Ariana"));

        Assert.Equal("AMB-02", chosen?.Id);
    }

    [Fact]
    public void Fleet_policy_falls_back_to_the_shortest_eta_and_returns_null_when_nothing_is_available()
    {
        var amb1 = new Ambulance("AMB-01", "Ambulance médicalisée 1", "Tunis", 8);
        var amb3 = new Ambulance("AMB-03", "Ambulance médicalisée 3", "Sousse", 14);
        var sfax = new Address("3 impasse des Oliviers", "Sfax", "3000", "Sfax");

        Assert.Equal("AMB-01", FleetPolicy.Select([amb3, amb1], sfax)?.Id);

        amb1.Engage();
        amb3.Engage();
        Assert.Null(FleetPolicy.Select([amb3, amb1], sfax));
    }
}
