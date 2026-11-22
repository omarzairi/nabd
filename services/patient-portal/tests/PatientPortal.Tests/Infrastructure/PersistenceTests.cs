using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using PatientPortal.Domain.Application;
using PatientPortal.Domain.Common;
using PatientPortal.Domain.Scheduling;
using PatientPortal.Infrastructure.Outbox;
using PatientPortal.Infrastructure.Persistence;
using PatientPortal.Tests.Support;

namespace PatientPortal.Tests.Infrastructure;

/// <summary>EF Core adapter on SQLite: the two double-booking guards and the transactional outbox.</summary>
public sealed class PersistenceTests
{
    private static readonly Actor Medecin = new("sub-belhadj", new HashSet<string> { Actor.MedecinRole }, null, null, "dr.belhadj");

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Slot_version_token_refuses_a_stale_slot_update()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await using var first = database.CreateContext();
        await using var second = database.CreateContext();
        var now = database.Clock.UtcNow();
        var slotA = await first.Slots.SingleAsync(s => s.Id == SeedIds.FreeSlotDridi, Ct);
        var slotB = await second.Slots.SingleAsync(s => s.Id == SeedIds.FreeSlotDridi, Ct);

        slotA.BookForRoutine(now);
        slotB.BookForRoutine(now);
        await new EfPortalUnitOfWork(first).CommitAsync(Ct);
        var conflict = await Assert.ThrowsAsync<ConcurrencyConflictException>(() => new EfPortalUnitOfWork(second).CommitAsync(Ct));

        Assert.True(conflict.Involves(nameof(Slot)));
    }

    [Fact]
    public async Task The_second_of_two_concurrent_bookings_is_refused_by_the_database()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await using var first = database.CreateContext();
        await using var second = database.CreateContext();
        var now = database.Clock.UtcNow();

        // Both transactions read the slot while it is still FREE…
        var slotA = await first.Slots.SingleAsync(s => s.Id == SeedIds.FreeSlotBelhadjInPerson, Ct);
        var slotB = await second.Slots.SingleAsync(s => s.Id == SeedIds.FreeSlotBelhadjInPerson, Ct);
        first.Appointments.Add(Appointment.BookRoutine(Guid.CreateVersion7(), Guid.CreateVersion7(), SeedIds.Ahmed, slotA, "A", null, now));
        second.Appointments.Add(Appointment.BookRoutine(Guid.CreateVersion7(), Guid.CreateVersion7(), SeedIds.Fatma, slotB, "B", null, now));

        // …only the first commit wins.
        await new EfPortalUnitOfWork(first).CommitAsync(Ct);
        await Assert.ThrowsAsync<ConcurrencyConflictException>(() => new EfPortalUnitOfWork(second).CommitAsync(Ct));

        await using var verify = database.CreateContext();
        Assert.Equal(1, await verify.Appointments.CountAsync(a => a.SlotId == SeedIds.FreeSlotBelhadjInPerson, Ct));
    }

    [Fact]
    public async Task Partial_unique_index_refuses_two_active_appointments_on_one_slot()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await using var db = database.CreateContext();
        var slot = await db.Slots.SingleAsync(s => s.Id == SeedIds.FreeSlotDridi, Ct);

        // Bypass the domain guard on purpose: the database must still refuse the duplicate.
        db.Appointments.Add(Appointment.Restore(Guid.CreateVersion7(), SeedIds.Ahmed, slot, AppointmentStatus.Booked, AppointmentType.Routine, "A", database.Clock.UtcNow()));
        db.Appointments.Add(Appointment.Restore(Guid.CreateVersion7(), SeedIds.Fatma, slot, AppointmentStatus.Booked, AppointmentType.Routine, "B", database.Clock.UtcNow()));

        await Assert.ThrowsAsync<ConcurrencyConflictException>(() => new EfPortalUnitOfWork(db).CommitAsync(Ct));
    }

    [Fact]
    public async Task Cancelled_appointments_do_not_hold_the_slot_index()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await using var db = database.CreateContext();
        var slot = await db.Slots.SingleAsync(s => s.Id == SeedIds.FreeSlotDridi, Ct);
        db.Appointments.Add(Appointment.Restore(Guid.CreateVersion7(), SeedIds.Ahmed, slot, AppointmentStatus.Cancelled, AppointmentType.Routine, "A", database.Clock.UtcNow()));
        db.Appointments.Add(Appointment.Restore(Guid.CreateVersion7(), SeedIds.Fatma, slot, AppointmentStatus.Booked, AppointmentType.Routine, "B", database.Clock.UtcNow()));

        await new EfPortalUnitOfWork(db).CommitAsync(Ct);
    }

    [Fact]
    public async Task Booking_writes_exactly_one_outbox_row_in_the_same_commit()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await using var db = database.CreateContext();
        var service = new AppointmentService(new EfPortalUnitOfWork(db), new UuidV7Generator(database.Clock), database.Clock);

        var appointment = await service.BookAsync(Medecin, SeedIds.Ahmed, SeedIds.FreeSlotBelhadjInPerson, "Suivi", null, Ct);

        await using var verify = database.CreateContext();
        var message = await verify.OutboxMessages.SingleAsync(Ct);
        Assert.Equal(OutboxMessageFactory.AppointmentsTopic, message.Topic);
        Assert.Equal(OutboxMessageFactory.AppointmentBookedType, message.Type);
        Assert.Equal("/nabd/patient-portal", message.Source);
        Assert.Equal(SeedIds.Ahmed.ToString(), message.MessageKey);
        Assert.Equal(SeedIds.Ahmed.ToString(), message.Subject);
        Assert.Equal(message.Id.ToString(), message.CorrelationId); // routine booking = root event
        Assert.Matches("^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$", message.TraceParent);
        Assert.Null(message.PublishedAt);
        var payload = JsonNode.Parse(message.Payload)!;
        Assert.Equal(appointment.Id.ToString(), payload["appointmentId"]!.GetValue<string>());
        Assert.Equal("ROUTINE", payload["type"]!.GetValue<string>());
        Assert.Equal("IN_PERSON", payload["mode"]!.GetValue<string>());
        Assert.Equal("2026-11-18T08:30:00Z", payload["start"]!.GetValue<string>());
        Assert.Null(payload["alertId"]);
    }

    [Fact]
    public async Task A_refused_commit_leaves_no_outbox_row_behind()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await using var loserDb = database.CreateContext();
        var staleSlot = await loserDb.Slots.SingleAsync(s => s.Id == SeedIds.FreeSlotBelhadjInPerson, Ct); // read while FREE

        await using (var winner = database.CreateContext())
        {
            var service = new AppointmentService(new EfPortalUnitOfWork(winner), new UuidV7Generator(database.Clock), database.Clock);
            await service.BookAsync(Medecin, SeedIds.Ahmed, SeedIds.FreeSlotBelhadjInPerson, "Suivi", null, Ct);
        }

        loserDb.Appointments.Add(Appointment.BookRoutine(Guid.CreateVersion7(), Guid.CreateVersion7(), SeedIds.Fatma, staleSlot, "B", null, database.Clock.UtcNow()));
        await Assert.ThrowsAsync<ConcurrencyConflictException>(() => new EfPortalUnitOfWork(loserDb).CommitAsync(Ct));

        await using var verify = database.CreateContext();
        Assert.Equal(1, await verify.OutboxMessages.CountAsync(Ct));
    }

    [Fact]
    public async Task Concurrent_requests_through_the_use_case_yield_one_booking_and_one_slot_unavailable()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();

        async Task<Exception?> BookAsync(Guid patientId)
        {
            await using var db = database.CreateContext();
            var service = new AppointmentService(new EfPortalUnitOfWork(db), new UuidV7Generator(database.Clock), database.Clock);
            try
            {
                await service.BookAsync(Medecin, patientId, SeedIds.FreeSlotBelhadjInPerson, "Suivi", null, Ct);
                return null;
            }
            catch (BusinessRuleException ex)
            {
                return ex;
            }
        }

        var results = await Task.WhenAll(Task.Run(() => BookAsync(SeedIds.Ahmed)), Task.Run(() => BookAsync(SeedIds.Fatma)));

        Assert.Single(results, r => r is null);
        var refused = Assert.IsType<BusinessRuleException>(Assert.Single(results, r => r is not null));
        Assert.Equal(DomainErrorCodes.SlotUnavailable, refused.Code);
    }
}
