using Microsoft.EntityFrameworkCore;
using PatientPortal.Domain.Application;
using PatientPortal.Domain.Common;
using PatientPortal.Domain.Emergency;
using PatientPortal.Domain.Practitioners;
using PatientPortal.Domain.Scheduling;
using PatientPortal.Infrastructure.Persistence;
using PatientPortal.Tests.Support;

namespace PatientPortal.Tests.Application;

public sealed class EmergencyCareServiceTests
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static EmergencyCareService Service(SqliteTestDatabase database, PortalDbContext db) =>
        new(new EfPortalUnitOfWork(db), new UuidV7Generator(database.Clock), database.Clock, new EmergencyOptions());

    private static EmergencyAppointmentCommand Tachycardia(Specialty? specialty = Specialty.Cardiology, Guid? practitionerId = null)
    {
        var alertId = Guid.CreateVersion7();
        return new EmergencyAppointmentCommand(SeedIds.Leila, alertId, alertId, practitionerId, specialty, ConsultationMode.Teleconsultation, "Tachycardie persistante");
    }

    [Fact]
    public async Task Emergency_appointment_takes_the_reserved_slot_within_the_search_window()
    {
        await using var database = await SqliteTestDatabase.CreateAsync(); // now = J 10:00, reserved slot at 10:30
        await using var db = database.CreateContext();
        var command = Tachycardia();

        var appointment = await Service(database, db).BookEmergencyAppointmentAsync(command, Ct);

        Assert.Equal(SeedIds.EmergencySlotBelhadj, appointment.SlotId);
        Assert.Equal(AppointmentType.Emergency, appointment.Type);
        Assert.Equal(command.AlertId, appointment.AlertId);
        Assert.Equal(command.AlertId, appointment.CorrelationId);
    }

    [Fact]
    public async Task Emergency_appointment_creates_a_slot_on_the_fly_when_none_is_free()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        database.Clock.SetUtcNow(new DateTimeOffset(2026, 11, 17, 12, 0, 30, TimeSpan.Zero)); // reserved slots are over
        await using var db = database.CreateContext();

        var appointment = await Service(database, db).BookEmergencyAppointmentAsync(Tachycardia(), Ct);

        await using var verify = database.CreateContext();
        var slot = await verify.Slots.SingleAsync(s => s.Id == appointment.SlotId, Ct);
        Assert.True(slot.EmergencyReserved);
        Assert.Equal(SlotStatus.Booked, slot.Status);
        Assert.Equal(SeedIds.DrBelhadj, slot.PractitionerId);
        Assert.Equal(new DateTime(2026, 11, 17, 12, 1, 0, DateTimeKind.Utc), slot.Start);
    }

    [Fact]
    public async Task An_explicit_practitioner_wins_over_the_specialty_and_an_unknown_one_is_not_found()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await using var db = database.CreateContext();

        var appointment = await Service(database, db).BookEmergencyAppointmentAsync(Tachycardia(Specialty.Cardiology, SeedIds.DrChaabane), Ct);
        await Assert.ThrowsAsync<NotFoundException>(() => Service(database, db).BookEmergencyAppointmentAsync(Tachycardia(null, Guid.CreateVersion7()), Ct));

        Assert.Equal(SeedIds.DrChaabane, appointment.PractitionerId);
    }

    [Fact]
    public async Task Dispatch_sends_the_local_ambulance_to_the_patient_address()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await using var db = database.CreateContext();
        var alertId = Guid.CreateVersion7();

        var dispatch = await Service(database, db).DispatchAsync(
            new AmbulanceDispatchCommand(SeedIds.Fatma, alertId, alertId, DispatchPriority.P1, "Détresse respiratoire", null), Ct);

        Assert.Equal("AMB-02", dispatch.AmbulanceId); // based in Ariana, like Fatma
        Assert.Equal("Ariana", dispatch.PickupAddress.City);
        Assert.Equal("Hôpital Nabd — Urgences", dispatch.Destination);
        Assert.Equal(11, dispatch.EtaMinutes);
    }

    [Fact]
    public async Task Dispatch_without_pickup_address_for_a_patient_without_address_is_a_state_conflict()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await using var db = database.CreateContext();
        var patient = await db.Patients.SingleAsync(p => p.Id == SeedIds.Youssef, Ct);
        patient.UpdateContact(patient.Contact with { Address = null }, database.Clock.UtcNow());
        await db.SaveChangesAsync(Ct);
        var alertId = Guid.CreateVersion7();

        var error = await Assert.ThrowsAsync<BusinessRuleException>(() => Service(database, db).DispatchAsync(
            new AmbulanceDispatchCommand(SeedIds.Youssef, alertId, alertId, DispatchPriority.P1, "Chute", null), Ct));

        Assert.Equal(DomainErrorCodes.PickupAddressUnknown, error.Code);
    }

    [Fact]
    public async Task Dispatch_is_refused_when_the_whole_fleet_is_engaged_and_cancel_frees_an_ambulance()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await using var db = database.CreateContext();
        var service = Service(database, db);
        AmbulanceDispatchCommand Command(Guid patientId) => new(patientId, Guid.CreateVersion7(), Guid.CreateVersion7(), DispatchPriority.P1, "Urgence", null);

        var first = await service.DispatchAsync(Command(SeedIds.Ahmed), Ct);
        await service.DispatchAsync(Command(SeedIds.Fatma), Ct);
        await service.DispatchAsync(Command(SeedIds.Mohamed), Ct);
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => service.DispatchAsync(Command(SeedIds.Youssef), Ct));

        var cancelled = await service.CancelDispatchAsync(first.Id, "Fausse alerte", Ct);
        var again = await service.CancelDispatchAsync(first.Id, "Fausse alerte", Ct);
        var retried = await service.DispatchAsync(Command(SeedIds.Youssef), Ct);

        Assert.Equal(DomainErrorCodes.NoAmbulanceAvailable, refused.Code);
        Assert.Equal(DispatchStatus.Cancelled, cancelled.Status);
        Assert.Equal(cancelled.CancelledAt, again.CancelledAt);
        Assert.Equal(first.AmbulanceId, retried.AmbulanceId);
    }
}
