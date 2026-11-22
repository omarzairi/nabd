using System.Net;
using Microsoft.EntityFrameworkCore;
using PatientPortal.Infrastructure.Outbox;
using PatientPortal.Tests.Support;

namespace PatientPortal.Tests.Api;

/// <summary>Brief step 2 / Review Focus #1: booking, double booking and idempotent replays.</summary>
public sealed class BookingTests(PortalApiFactory factory) : IClassFixture<PortalApiFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static string AppointmentsOf(Guid patientId) => $"/api/v1/patients/{patientId}/appointments";

    private static string Booking(Guid slotId, string reason = "Consultation de suivi — insuffisance cardiaque", string? mode = null) =>
        mode is null
            ? $$"""{"slotId":"{{slotId}}","reason":"{{reason}}"}"""
            : $$"""{"slotId":"{{slotId}}","reason":"{{reason}}","mode":"{{mode}}"}""";

    [Fact]
    public async Task Booking_a_free_slot_returns_201_with_location_and_etag()
    {
        var client = factory.ClientFor(TestUser.Patient(SeedIds.Ahmed));

        var response = await client.PostJsonAsync(AppointmentsOf(SeedIds.Ahmed), Booking(SeedIds.FreeSlotBelhadjInPerson, mode: "IN_PERSON"), Guid.NewGuid().ToString());

        var body = await ApiAssert.JsonBody(response, HttpStatusCode.Created, "Appointment");
        var id = body.GetProperty("id").GetString();
        Assert.Equal($"/api/v1/appointments/{id}", response.Headers.Location?.OriginalString);
        Assert.Equal("\"1\"", response.ETag());
        Assert.Equal("BOOKED", body.GetProperty("status").GetString());
        Assert.Equal("ROUTINE", body.GetProperty("type").GetString());
        Assert.Equal("2026-11-18T08:30:00Z", body.GetProperty("start").GetString());
        Assert.False(body.TryGetProperty("alertId", out _));

        var read = await client.GetAsync(response.Headers.Location!, Ct);
        await ApiAssert.JsonBody(read, HttpStatusCode.OK, "Appointment");
    }

    [Fact]
    public async Task Concurrent_booking_of_one_slot_yields_exactly_one_201_and_409_for_the_others()
    {
        var patients = new[] { SeedIds.Ahmed, SeedIds.Fatma, SeedIds.Mohamed, SeedIds.Leila, SeedIds.Youssef, SeedIds.Patient(6) };
        using var start = new SemaphoreSlim(0);
        var attempts = patients.Select(async patientId =>
        {
            var client = factory.ClientFor(TestUser.Patient(patientId));
            await start.WaitAsync(Ct);
            return await client.PostJsonAsync(AppointmentsOf(patientId), Booking(SeedIds.FreeSlotDridi), Guid.NewGuid().ToString());
        }).ToList();

        start.Release(patients.Length);
        var responses = await Task.WhenAll(attempts);

        Assert.Single(responses, r => r.StatusCode == HttpStatusCode.Created);
        foreach (var refused in responses.Where(r => r.StatusCode != HttpStatusCode.Created))
        {
            await ApiAssert.Problem(refused, HttpStatusCode.Conflict, "SLOT_UNAVAILABLE");
        }

        await using var db = factory.CreateDbContext();
        Assert.Equal(1, await db.Appointments.CountAsync(a => a.SlotId == SeedIds.FreeSlotDridi, Ct));
    }

    [Fact]
    public async Task Replaying_the_same_key_returns_the_identical_201_and_creates_a_single_row()
    {
        var client = factory.ClientFor(TestUser.Patient(SeedIds.Fatma));
        var key = Guid.NewGuid().ToString();
        var request = Booking(SeedIds.FreeSlotBelhadjTele, "Téléconsultation de contrôle", "TELECONSULTATION");

        var first = await client.PostJsonAsync(AppointmentsOf(SeedIds.Fatma), request, key);
        var replay = await client.PostJsonAsync(AppointmentsOf(SeedIds.Fatma), request, key);

        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        Assert.Equal(HttpStatusCode.Created, replay.StatusCode);
        Assert.Equal(await first.BodyAsync(), await replay.BodyAsync());
        Assert.Equal(first.Headers.Location, replay.Headers.Location);
        Assert.Equal(first.ETag(), replay.ETag());

        await using var db = factory.CreateDbContext();
        Assert.Equal(1, await db.Appointments.CountAsync(a => a.SlotId == SeedIds.FreeSlotBelhadjTele, Ct));
        Assert.Equal(1, await db.OutboxMessages.CountAsync(m => m.Type == OutboxMessageFactory.AppointmentBookedType && m.Payload.Contains(SeedIds.FreeSlotBelhadjTele.ToString()), Ct));
    }

    [Fact]
    public async Task Reusing_a_key_with_a_different_body_is_422()
    {
        var client = factory.ClientFor(TestUser.Patient(SeedIds.Leila));
        var key = Guid.NewGuid().ToString();
        var first = await client.PostJsonAsync(AppointmentsOf(SeedIds.Leila), Booking(SeedIds.FreeSlotBelhadjJ2, "Premier motif"), key);

        var reused = await client.PostJsonAsync(AppointmentsOf(SeedIds.Leila), Booking(SeedIds.FreeSlotBelhadjJ2, "Autre motif"), key);

        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        await ApiAssert.Problem(reused, HttpStatusCode.UnprocessableEntity, "IDEMPOTENCY_KEY_REUSED");
    }

    [Fact]
    public async Task Missing_idempotency_key_is_400()
    {
        var response = await factory.ClientFor(TestUser.Patient(SeedIds.Ahmed))
            .PostJsonAsync(AppointmentsOf(SeedIds.Ahmed), Booking(SeedIds.FreeSlotBelhadjJ2), idempotencyKey: null);

        var problem = await ApiAssert.Problem(response, HttpStatusCode.BadRequest, "IDEMPOTENCY_KEY_MISSING");
        Assert.Equal("https://nabd.tn/problems/idempotency-key-missing", problem.GetProperty("type").GetString());
    }

    [Fact]
    public async Task An_idempotency_key_longer_than_255_characters_is_400()
    {
        var response = await factory.ClientFor(TestUser.Patient(SeedIds.Ahmed))
            .PostJsonAsync(AppointmentsOf(SeedIds.Ahmed), Booking(SeedIds.FreeSlotBelhadjJ2), new string('k', 256));

        await ApiAssert.Problem(response, HttpStatusCode.BadRequest, "VALIDATION_ERROR");
    }

    [Fact]
    public async Task Keys_are_scoped_per_caller()
    {
        var key = Guid.NewGuid().ToString();
        var mohamed = await factory.ClientFor(TestUser.Patient(SeedIds.Mohamed))
            .PostJsonAsync(AppointmentsOf(SeedIds.Mohamed), Booking(SeedIds.Slot(6), mode: "TELECONSULTATION"), key);

        var youssef = await factory.ClientFor(TestUser.Patient(SeedIds.Youssef))
            .PostJsonAsync(AppointmentsOf(SeedIds.Youssef), Booking(SeedIds.Slot(6), mode: "TELECONSULTATION"), key);

        Assert.Equal(HttpStatusCode.Created, mohamed.StatusCode);
        await ApiAssert.Problem(youssef, HttpStatusCode.Conflict, "SLOT_UNAVAILABLE"); // processed, not replayed
    }

    [Theory]
    [InlineData("0190a000-0000-7000-8002-000000000001", HttpStatusCode.Conflict, "SLOT_UNAVAILABLE")] // already booked
    [InlineData("0190a000-0000-7000-8002-000000000009", HttpStatusCode.Conflict, "SLOT_UNAVAILABLE")] // emergency-reserved
    [InlineData("0190a000-0000-7000-8002-000000000012", HttpStatusCode.Conflict, "SLOT_UNAVAILABLE")] // blocked
    [InlineData("0190a000-0000-7000-8002-0000000000ff", HttpStatusCode.NotFound, "NOT_FOUND")]
    public async Task Unbookable_slots_are_refused(string slotId, HttpStatusCode status, string code)
    {
        var response = await factory.ClientFor(TestUser.Medecin)
            .PostJsonAsync(AppointmentsOf(SeedIds.Ahmed), Booking(Guid.Parse(slotId)), Guid.NewGuid().ToString());

        await ApiAssert.Problem(response, status, code);
    }

    [Fact]
    public async Task A_mode_that_differs_from_the_slot_is_a_conflict()
    {
        var response = await factory.ClientFor(TestUser.Medecin)
            .PostJsonAsync(AppointmentsOf(SeedIds.Ahmed), Booking(SeedIds.FreeSlotBelhadjJ2, mode: "TELECONSULTATION"), Guid.NewGuid().ToString());

        await ApiAssert.Problem(response, HttpStatusCode.Conflict, "SLOT_MODE_MISMATCH");
    }

    [Theory]
    [InlineData("""{"slotId":"0190a000-0000-7000-8002-000000000004"}""", "reason")]
    [InlineData("""{"slotId":"pas-un-uuid","reason":"x"}""", "slotId")]
    [InlineData("""{"slotId":"0190a000-0000-7000-8002-000000000004","reason":""}""", "reason")]
    [InlineData("""{"slotId":"0190a000-0000-7000-8002-000000000004","reason":"x","mode":"VISIO"}""", "mode")]
    [InlineData("""{"slotId":"0190a000-0000-7000-8002-000000000004","reason":"x","patientId":"0190a000-0000-7000-8000-000000000002"}""", "patientId")]
    [InlineData("""[1,2]""", "body")]
    public async Task Bodies_violating_the_contract_schema_are_400_with_field_errors(string json, string field)
    {
        var response = await factory.ClientFor(TestUser.Medecin).PostJsonAsync(AppointmentsOf(SeedIds.Ahmed), json, Guid.NewGuid().ToString());

        var problem = await ApiAssert.Problem(response, HttpStatusCode.BadRequest, "VALIDATION_ERROR");
        Assert.Contains(problem.GetProperty("errors").EnumerateArray(), e => e.GetProperty("field").GetString() == field);
    }

    [Fact]
    public async Task Malformed_json_and_wrong_media_types_are_rejected()
    {
        var client = factory.ClientFor(TestUser.Medecin);

        await ApiAssert.Problem(
            await client.PostJsonAsync(AppointmentsOf(SeedIds.Ahmed), "{\"slotId\":", Guid.NewGuid().ToString()),
            HttpStatusCode.BadRequest, "VALIDATION_ERROR");
        await ApiAssert.Problem(
            await client.PostJsonAsync(AppointmentsOf(SeedIds.Ahmed), Booking(SeedIds.FreeSlotBelhadjJ2), Guid.NewGuid().ToString(), "text/plain"),
            HttpStatusCode.UnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE");
    }

    [Fact]
    public async Task A_patient_cannot_book_for_another_patient_and_services_cannot_book_routine_appointments()
    {
        var bola = await factory.ClientFor(TestUser.Patient(SeedIds.Ahmed))
            .PostJsonAsync(AppointmentsOf(SeedIds.Fatma), Booking(SeedIds.FreeSlotBelhadjJ2), Guid.NewGuid().ToString());
        var service = await factory.ClientFor(TestUser.Orchestrator)
            .PostJsonAsync(AppointmentsOf(SeedIds.Fatma), Booking(SeedIds.FreeSlotBelhadjJ2), Guid.NewGuid().ToString());

        await ApiAssert.Problem(bola, HttpStatusCode.Forbidden, "FORBIDDEN");
        await ApiAssert.Problem(service, HttpStatusCode.Forbidden, "FORBIDDEN");
    }
}
