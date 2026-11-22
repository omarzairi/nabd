using System.Net;
using Microsoft.EntityFrameworkCore;
using PatientPortal.Domain.Emergency;
using PatientPortal.Infrastructure.Outbox;
using PatientPortal.Tests.Support;

namespace PatientPortal.Tests.Api;

/// <summary>Brief step 4: emergency resources, reserved to the care orchestrator (saga steps and compensations).</summary>
public sealed class EmergencyEndpointTests(PortalApiFactory factory) : IClassFixture<PortalApiFactory>
{
    private const string EmergencyAppointments = "/api/v1/emergency/appointments";
    private const string Dispatches = "/api/v1/emergency/ambulance-dispatches";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static string EmergencyAppointment(Guid patientId, Guid interventionId, string specialty = "CARDIOLOGY") =>
        $$"""{"patientId":"{{patientId}}","alertId":"{{interventionId}}","interventionId":"{{interventionId}}","specialty":"{{specialty}}","mode":"TELECONSULTATION","reason":"Tachycardie persistante — NEWS2 = 5 (risque moyen)"}""";

    private static string Dispatch(Guid patientId, Guid interventionId, string extra = "") =>
        $$"""{"patientId":"{{patientId}}","alertId":"{{interventionId}}","interventionId":"{{interventionId}}","priority":"P1","reason":"Suspicion d'événement cardiaque — NEWS2 = 9 (risque élevé)"{{extra}}}""";

    [Fact]
    public async Task Orchestrator_books_the_reserved_emergency_slot_and_a_replay_returns_the_same_appointment()
    {
        var orchestrator = factory.ClientFor(TestUser.Orchestrator);
        var interventionId = Guid.CreateVersion7();
        var key = $"{interventionId}:emergency-appointment";

        var first = await orchestrator.PostJsonAsync(EmergencyAppointments, EmergencyAppointment(SeedIds.Leila, interventionId), key);
        var replay = await orchestrator.PostJsonAsync(EmergencyAppointments, EmergencyAppointment(SeedIds.Leila, interventionId), key);

        var body = await ApiAssert.JsonBody(first, HttpStatusCode.Created, "Appointment");
        Assert.Equal($"/api/v1/appointments/{body.GetProperty("id").GetString()}", first.Headers.Location?.OriginalString);
        Assert.Equal("EMERGENCY", body.GetProperty("type").GetString());
        Assert.Equal(SeedIds.EmergencySlotBelhadj.ToString(), body.GetProperty("slotId").GetString());
        Assert.Equal(interventionId.ToString(), body.GetProperty("alertId").GetString());
        Assert.Equal(await first.BodyAsync(), await replay.BodyAsync());

        await using var db = factory.CreateDbContext();
        Assert.Equal(1, await db.Appointments.CountAsync(a => a.InterventionId == interventionId, Ct));
        var booked = await db.OutboxMessages.SingleAsync(m => m.Type == OutboxMessageFactory.AppointmentBookedType && m.Payload.Contains(interventionId.ToString()), Ct);
        Assert.Equal(interventionId.ToString(), booked.CorrelationId); // alert chain: correlationid = alertId
    }

    [Fact]
    public async Task An_emergency_is_never_refused_for_lack_of_a_slot()
    {
        var orchestrator = factory.ClientFor(TestUser.Orchestrator);
        var responses = new List<HttpResponseMessage>();
        foreach (var patient in new[] { SeedIds.Fatma, SeedIds.Mohamed })
        {
            var interventionId = Guid.CreateVersion7();
            responses.Add(await orchestrator.PostJsonAsync(EmergencyAppointments, EmergencyAppointment(patient, interventionId, "PNEUMOLOGY"), $"{interventionId}:emergency-appointment"));
        }

        var slots = new List<string?>();
        foreach (var response in responses)
        {
            slots.Add((await ApiAssert.JsonBody(response, HttpStatusCode.Created, "Appointment")).GetProperty("slotId").GetString());
        }

        Assert.Equal(SeedIds.Slot(10).ToString(), slots[0]); // Dr Chaabane's reserved slot…
        Assert.NotEqual(slots[0], slots[1]); // …then a slot created on the fly
    }

    [Theory]
    [InlineData("svc-dashboard")]
    [InlineData("svc-mcp")]
    public async Task Other_service_accounts_cannot_use_emergency_resources(string clientId)
    {
        var client = factory.ClientFor(TestUser.Service(clientId));
        var interventionId = Guid.CreateVersion7();

        var appointment = await client.PostJsonAsync(EmergencyAppointments, EmergencyAppointment(SeedIds.Leila, interventionId), Guid.NewGuid().ToString());
        var dispatch = await client.PostJsonAsync(Dispatches, Dispatch(SeedIds.Ahmed, interventionId), Guid.NewGuid().ToString());
        var read = await client.GetPathAsync($"{Dispatches}/{Guid.CreateVersion7()}");

        await ApiAssert.Problem(appointment, HttpStatusCode.Forbidden, "FORBIDDEN");
        await ApiAssert.Problem(dispatch, HttpStatusCode.Forbidden, "FORBIDDEN");
        await ApiAssert.Problem(read, HttpStatusCode.Forbidden, "FORBIDDEN");
    }

    [Fact]
    public async Task Humans_cannot_book_emergencies_or_dispatch_ambulances()
    {
        var interventionId = Guid.CreateVersion7();
        foreach (var user in new[] { TestUser.Medecin, TestUser.Admin, TestUser.Patient(SeedIds.Leila) })
        {
            var client = factory.ClientFor(user);
            await ApiAssert.Problem(await client.PostJsonAsync(EmergencyAppointments, EmergencyAppointment(SeedIds.Leila, interventionId), "k"), HttpStatusCode.Forbidden, "FORBIDDEN");
            await ApiAssert.Problem(await client.PostJsonAsync(Dispatches, Dispatch(SeedIds.Leila, interventionId), "k"), HttpStatusCode.Forbidden, "FORBIDDEN");
        }
    }

    [Fact]
    public async Task Emergency_requests_need_a_key_a_known_patient_and_a_valid_body()
    {
        var orchestrator = factory.ClientFor(TestUser.Orchestrator);

        await ApiAssert.Problem(await orchestrator.PostJsonAsync(EmergencyAppointments, EmergencyAppointment(SeedIds.Leila, Guid.CreateVersion7()), null), HttpStatusCode.BadRequest, "IDEMPOTENCY_KEY_MISSING");
        await ApiAssert.Problem(await orchestrator.PostJsonAsync(EmergencyAppointments, EmergencyAppointment(Guid.CreateVersion7(), Guid.CreateVersion7()), "k1"), HttpStatusCode.NotFound, "NOT_FOUND");
        await ApiAssert.Problem(await orchestrator.PostJsonAsync(Dispatches, Dispatch(SeedIds.Ahmed, Guid.CreateVersion7(), ",\"priority2\":1"), "k2"), HttpStatusCode.BadRequest, "VALIDATION_ERROR");
        await ApiAssert.Problem(await orchestrator.PostJsonAsync(Dispatches, """{"patientId":"0190a000-0000-7000-8000-000000000001"}""", "k3"), HttpStatusCode.BadRequest, "VALIDATION_ERROR");
    }

    [Fact]
    public async Task Dispatch_get_and_cancel_follow_the_saga_contract()
    {
        var orchestrator = factory.ClientFor(TestUser.Orchestrator);
        var interventionId = Guid.CreateVersion7();
        var key = $"{interventionId}:ambulance-dispatch";

        var dispatched = await orchestrator.PostJsonAsync(Dispatches, Dispatch(SeedIds.Ahmed, interventionId), key);
        var replay = await orchestrator.PostJsonAsync(Dispatches, Dispatch(SeedIds.Ahmed, interventionId), key);
        var body = await ApiAssert.JsonBody(dispatched, HttpStatusCode.Created, "AmbulanceDispatch");
        var id = body.GetProperty("id").GetString();
        Assert.Equal($"/api/v1/emergency/ambulance-dispatches/{id}", dispatched.Headers.Location?.OriginalString);
        Assert.Equal("AMB-01", body.GetProperty("ambulanceId").GetString());
        Assert.Equal("DISPATCHED", body.GetProperty("status").GetString());
        Assert.Equal("12 rue de la Liberté", body.GetProperty("pickupAddress").GetProperty("line").GetString());
        Assert.Equal(8, body.GetProperty("etaMinutes").GetInt32());
        Assert.Equal(await dispatched.BodyAsync(), await replay.BodyAsync());

        var read = await factory.ClientFor(TestUser.Medecin).GetPathAsync($"{Dispatches}/{id}");
        await ApiAssert.JsonBody(read, HttpStatusCode.OK, "AmbulanceDispatch");

        var cancel = await orchestrator.PostJsonAsync($"{Dispatches}/{id}/cancel", """{"reason":"Fausse alerte confirmée par le Dr Belhadj"}""");
        var again = await orchestrator.PostJsonAsync($"{Dispatches}/{id}/cancel", """{"reason":"Fausse alerte confirmée par le Dr Belhadj"}""");
        var cancelled = await ApiAssert.JsonBody(cancel, HttpStatusCode.OK, "AmbulanceDispatch");
        var cancelledAgain = await ApiAssert.JsonBody(again, HttpStatusCode.OK, "AmbulanceDispatch");
        Assert.Equal("CANCELLED", cancelled.GetProperty("status").GetString());
        Assert.Equal(cancelled.GetProperty("cancelledAt").GetString(), cancelledAgain.GetProperty("cancelledAt").GetString());

        await using var db = factory.CreateDbContext();
        Assert.Equal(1, await db.AmbulanceDispatches.CountAsync(d => d.InterventionId == interventionId, Ct));
        Assert.Equal(AmbulanceStatus.Available, (await db.Ambulances.SingleAsync(a => a.Id == "AMB-01", Ct)).Status);
        var events = await db.OutboxMessages.Where(m => m.Topic == OutboxMessageFactory.DispatchesTopic && m.Payload.Contains(id!)).ToListAsync(Ct);
        Assert.Equal(
            [OutboxMessageFactory.AmbulanceCancelledType, OutboxMessageFactory.AmbulanceDispatchedType],
            events.Select(e => e.Type).Order(StringComparer.Ordinal));
        Assert.All(events, e => Assert.Equal(interventionId.ToString(), e.CorrelationId));
    }

    [Fact]
    public async Task Cancellation_is_for_the_orchestrator_and_admins_only()
    {
        var medecin = await factory.ClientFor(TestUser.Medecin).PostJsonAsync($"{Dispatches}/{Guid.CreateVersion7()}/cancel", """{"reason":"x"}""");
        var admin = await factory.ClientFor(TestUser.Admin).PostJsonAsync($"{Dispatches}/{Guid.CreateVersion7()}/cancel", """{"reason":"x"}""");
        var invalid = await factory.ClientFor(TestUser.Admin).PostJsonAsync($"{Dispatches}/{Guid.CreateVersion7()}/cancel", """{}""");

        await ApiAssert.Problem(medecin, HttpStatusCode.Forbidden, "FORBIDDEN");
        await ApiAssert.Problem(admin, HttpStatusCode.NotFound, "NOT_FOUND");
        await ApiAssert.Problem(invalid, HttpStatusCode.BadRequest, "VALIDATION_ERROR");
    }

    [Fact]
    public async Task An_explicit_pickup_address_wins_over_the_patient_address()
    {
        var interventionId = Guid.CreateVersion7();
        var response = await factory.ClientFor(TestUser.Orchestrator).PostJsonAsync(
            Dispatches,
            Dispatch(SeedIds.Youssef, interventionId, ",\"pickupAddress\":{\"line\":\"Marché central\",\"city\":\"Sousse\",\"postalCode\":\"4000\"}"),
            $"{interventionId}:ambulance-dispatch");

        var body = await ApiAssert.JsonBody(response, HttpStatusCode.Created, "AmbulanceDispatch");
        Assert.Equal("Sousse", body.GetProperty("pickupAddress").GetProperty("city").GetString());
        Assert.Equal("AMB-03", body.GetProperty("ambulanceId").GetString()); // stationed in Sousse
    }
}

/// <summary>Fleet exhaustion runs on its own database.</summary>
public sealed class FleetExhaustionTests(PortalApiFactory factory) : IClassFixture<PortalApiFactory>
{
    [Fact]
    public async Task No_available_ambulance_is_409()
    {
        var orchestrator = factory.ClientFor(TestUser.Orchestrator);
        var statuses = new List<HttpStatusCode>();
        HttpResponseMessage? last = null;
        foreach (var patient in new[] { SeedIds.Ahmed, SeedIds.Fatma, SeedIds.Mohamed, SeedIds.Youssef })
        {
            var interventionId = Guid.CreateVersion7();
            last = await orchestrator.PostJsonAsync(
                "/api/v1/emergency/ambulance-dispatches",
                $$"""{"patientId":"{{patient}}","alertId":"{{interventionId}}","interventionId":"{{interventionId}}","priority":"P2","reason":"Chute"}""",
                $"{interventionId}:ambulance-dispatch");
            statuses.Add(last.StatusCode);
        }

        Assert.Equal([HttpStatusCode.Created, HttpStatusCode.Created, HttpStatusCode.Created, HttpStatusCode.Conflict], statuses);
        await ApiAssert.Problem(last!, HttpStatusCode.Conflict, "NO_AMBULANCE_AVAILABLE");
    }
}
