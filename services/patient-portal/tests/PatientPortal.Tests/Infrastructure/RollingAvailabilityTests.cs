using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using PatientPortal.Domain.Practitioners;
using PatientPortal.Domain.Scheduling;
using PatientPortal.Infrastructure.Hosting;
using PatientPortal.Infrastructure.Persistence;
using PatientPortal.Tests.Support;
using Xunit;

namespace PatientPortal.Tests.Infrastructure;

/// <summary>
/// Rolling availability. Reference time: Tuesday 17 November 2026, 10:00 UTC = 11:00 in Tunis (UTC+1). Horizon of
/// 14 days: Tuesday 17 → Monday 30 November. One practitioner gets 9 full weekdays × 10 slots + 2 Saturdays × 6 slots
/// + today's 5 slots still ahead (11:30, 14:00, 14:30, 15:00, 15:30) = 107 slots.
/// </summary>
public sealed class RollingAvailabilityTests
{
    private const int FullHorizon = 107;
    private static readonly TimeSpan Tunis = TimeSpan.FromHours(1);
    private static readonly Guid InPersonOnly = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid AlsoRemote = Guid.Parse("22222222-2222-2222-2222-222222222222");

    [Fact]
    public async Task Fills_an_empty_horizon_with_future_slots_only()
    {
        await using var database = await CreateDatabaseAsync(new Practitioner(InPersonOnly, "Dr", "Amel", "Test",
            PractitionerRole.Physician, Specialty.Cardiology, null, acceptsTeleconsultation: false));

        Assert.Equal(FullHorizon, await RunAsync(database));

        await using var db = database.CreateContext();
        var slots = await db.Slots.ToListAsync(TestContext.Current.CancellationToken);
        var now = database.Clock.GetUtcNow().UtcDateTime;
        Assert.Equal(FullHorizon, slots.Count);
        Assert.All(slots, s =>
        {
            Assert.True(s.Start > now);
            Assert.Equal(SlotStatus.Free, s.Status);
            Assert.False(s.EmergencyReserved);
            Assert.Equal(TimeSpan.FromMinutes(30), s.End - s.Start);
            Assert.Equal(SlotAvailabilityGenerator.SlotId(InPersonOnly, s.Start), s.Id);
        });
        Assert.DoesNotContain(slots, s => Local(s.Start).DayOfWeek == DayOfWeek.Sunday);
        Assert.Equal(new DateTime(2026, 11, 17, 11, 30, 0), Local(slots.Min(s => s.Start)).DateTime);
    }

    [Fact]
    public async Task A_second_run_creates_nothing()
    {
        await using var database = await CreateDatabaseAsync(new Practitioner(InPersonOnly, "Dr", "Amel", "Test",
            PractitionerRole.Physician, Specialty.Cardiology, null, acceptsTeleconsultation: false));

        Assert.Equal(FullHorizon, await RunAsync(database));
        Assert.Equal(0, await RunAsync(database));

        await using var db = database.CreateContext();
        Assert.Equal(FullHorizon, await db.Slots.CountAsync(TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task Skips_template_slots_overlapping_booked_blocked_or_emergency_slots_and_leaves_them_untouched()
    {
        await using var database = await CreateDatabaseAsync(new Practitioner(InPersonOnly, "Dr", "Amel", "Test",
            PractitionerRole.Physician, Specialty.Cardiology, null, acceptsTeleconsultation: false));
        var booked = Slot.Create(Guid.NewGuid(), InPersonOnly, Utc(2026, 11, 18, 9, 15), 30, ConsultationMode.InPerson,
            emergencyReserved: false, SlotStatus.Booked);                 // overlaps 09:00 and 09:30
        var blocked = Slot.Create(Guid.NewGuid(), InPersonOnly, Utc(2026, 11, 19, 14, 0), 30, ConsultationMode.InPerson,
            emergencyReserved: false, SlotStatus.Blocked);                // same slot as 14:00
        var emergency = Slot.Create(Guid.NewGuid(), InPersonOnly, Utc(2026, 11, 20, 10, 5), Slot.EmergencyDurationMinutes,
            ConsultationMode.InPerson, emergencyReserved: true);            // inside 10:00
        await using (var db = database.CreateContext())
        {
            db.Slots.AddRange(booked, blocked, emergency);
            await db.SaveChangesAsync(TestContext.Current.CancellationToken);
        }

        Assert.Equal(FullHorizon - 4, await RunAsync(database));

        await using var check = database.CreateContext();
        var slots = await check.Slots.ToListAsync(TestContext.Current.CancellationToken);
        Assert.Equal(FullHorizon - 1, slots.Count);
        foreach (var existing in new[] { booked, blocked, emergency })
        {
            var stored = Assert.Single(slots, s => s.Id == existing.Id);
            Assert.Equal(existing.Status, stored.Status);
            Assert.Equal(existing.Start, stored.Start);
            Assert.DoesNotContain(slots, s => s.Id != existing.Id && s.Start < existing.End && existing.Start < s.End);
        }
    }

    [Fact]
    public async Task Offers_teleconsultation_only_to_practitioners_who_accept_it()
    {
        await using var database = await CreateDatabaseAsync(
            new Practitioner(InPersonOnly, "Dr", "Amel", "Test", PractitionerRole.Physician, Specialty.Cardiology, null,
                acceptsTeleconsultation: false),
            new Practitioner(AlsoRemote, "Dr", "Sami", "Test", PractitionerRole.Physician, Specialty.Cardiology, null,
                acceptsTeleconsultation: true));

        Assert.Equal(2 * FullHorizon, await RunAsync(database));

        await using var db = database.CreateContext();
        var slots = await db.Slots.ToListAsync(TestContext.Current.CancellationToken);
        Assert.All(slots.Where(s => s.PractitionerId == InPersonOnly), s => Assert.Equal(ConsultationMode.InPerson, s.Mode));
        var remote = slots.Where(s => s.PractitionerId == AlsoRemote).OrderBy(s => s.Start).ToList();
        Assert.Contains(remote, s => s.Mode == ConsultationMode.Teleconsultation);
        Assert.Contains(remote, s => s.Mode == ConsultationMode.InPerson);
        // A full weekday alternates, starting in person at 09:00.
        var wednesday = remote.Where(s => Local(s.Start).Day == 18).Select(s => s.Mode).ToList();
        Assert.Equal(10, wednesday.Count);
        Assert.Equal(Enumerable.Range(0, 10).Select(i => i % 2 == 0 ? ConsultationMode.InPerson : ConsultationMode.Teleconsultation), wednesday);
    }

    private static async Task<SqliteTestDatabase> CreateDatabaseAsync(params Practitioner[] practitioners)
    {
        var database = await SqliteTestDatabase.CreateAsync(seed: false);
        await using var db = database.CreateContext();
        db.Practitioners.AddRange(practitioners);
        await db.SaveChangesAsync(TestContext.Current.CancellationToken);
        return database;
    }

    private static async Task<int> RunAsync(SqliteTestDatabase database)
    {
        await using PortalDbContext db = database.CreateContext();
        var generator = new SlotAvailabilityGenerator(db, new RollingAvailabilityOptions(), database.Clock,
            NullLogger<SlotAvailabilityGenerator>.Instance);
        return await generator.EnsureAsync(TestContext.Current.CancellationToken);
    }

    private static DateTime Utc(int year, int month, int day, int hour, int minute) =>
        new DateTimeOffset(year, month, day, hour, minute, 0, Tunis).UtcDateTime;

    private static DateTimeOffset Local(DateTime utc) => new DateTimeOffset(DateTime.SpecifyKind(utc, DateTimeKind.Utc)).ToOffset(Tunis);
}
