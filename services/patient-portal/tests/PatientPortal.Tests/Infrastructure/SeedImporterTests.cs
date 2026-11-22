using Microsoft.EntityFrameworkCore;
using PatientPortal.Domain.Prescriptions;
using PatientPortal.Domain.Scheduling;
using PatientPortal.Infrastructure.Seed;
using PatientPortal.Tests.Support;

namespace PatientPortal.Tests.Infrastructure;

public sealed class SeedImporterTests
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Seed_is_loaded_from_the_shared_contract_file()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await using var db = database.CreateContext();

        Assert.Equal(6, await db.Patients.CountAsync(Ct));
        Assert.Equal(4, await db.Practitioners.CountAsync(Ct)); // the administrator is not a practitioner
        Assert.Equal(12, await db.Slots.CountAsync(Ct));
        Assert.Equal(3, await db.Appointments.CountAsync(Ct));
        Assert.Equal(3, await db.Ambulances.CountAsync(Ct));
        Assert.Equal(6, await db.Prescriptions.CountAsync(Ct));
    }

    [Fact]
    public async Task Slots_are_relative_to_the_load_day_and_seeded_bookings_are_consistent()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await using var db = database.CreateContext();

        var free = await db.Slots.SingleAsync(s => s.Id == SeedIds.FreeSlotBelhadjInPerson, Ct);
        var booked = await db.Slots.SingleAsync(s => s.Id == SeedIds.SlotBookedByAhmed, Ct);
        var appointment = await db.Appointments.SingleAsync(a => a.Id == SeedIds.AhmedAppointment, Ct);

        Assert.Equal(new DateTime(2026, 11, 18, 8, 30, 0, DateTimeKind.Utc), free.Start);
        Assert.Equal(DateTimeKind.Utc, free.Start.Kind);
        Assert.Equal(SlotStatus.Free, free.Status);
        Assert.Equal(SlotStatus.Booked, booked.Status);
        Assert.Equal(booked.Start, appointment.Start);
        Assert.Equal(booked.End, appointment.End);
    }

    [Fact]
    public async Task Prescription_lines_are_completed_from_the_medicine_reference_table()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await using var db = database.CreateContext();

        var ahmed = await db.Prescriptions.SingleAsync(p => p.PatientId == SeedIds.Ahmed, Ct);
        var youssef = await db.Prescriptions.SingleAsync(p => p.PatientId == SeedIds.Youssef, Ct);

        Assert.Equal("CNV-MED-0001", ahmed.PrescriberConventionCode);
        var bisoprolol = ahmed.Lines.Single(l => l.LineNumber == 1);
        Assert.Equal(("PCTF000001", "BISONABD 5 mg", "Bisoprolol", "C07AB07", MedicineCategory.E), (bisoprolol.CodePct, bisoprolol.BrandName, bisoprolol.Dci, bisoprolol.AtcCode, bisoprolol.Category));
        Assert.Equal(MedicineCategory.NotReimbursable, youssef.Lines.Single(l => l.CodePct == "PCTF000013").Category);
    }

    [Fact]
    public async Task Importing_again_inserts_nothing_and_keeps_user_changes()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await using var db = database.CreateContext();
        var ahmed = await db.Patients.SingleAsync(p => p.Id == SeedIds.Ahmed, Ct);
        ahmed.UpdateContact(ahmed.Contact with { Phone = "+21629999999" }, database.Clock.GetUtcNow().UtcDateTime);
        await db.SaveChangesAsync(Ct);

        database.Clock.Advance(TimeSpan.FromDays(2)); // a restart two days later must not move the slots
        var inserted = await SeedImporter.ImportAsync(db, SeedImporter.Read(TestPaths.SeedData), database.Clock.GetUtcNow().UtcDateTime, Ct);

        await using var verify = database.CreateContext();
        Assert.Equal(0, inserted);
        Assert.Equal("+21629999999", (await verify.Patients.SingleAsync(p => p.Id == SeedIds.Ahmed, Ct)).Phone);
        Assert.Equal(new DateTime(2026, 11, 18, 8, 30, 0, DateTimeKind.Utc), (await verify.Slots.SingleAsync(s => s.Id == SeedIds.FreeSlotBelhadjInPerson, Ct)).Start);
    }
}
