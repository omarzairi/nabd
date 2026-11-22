using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using PatientPortal.Domain.Scheduling;
using PatientPortal.Infrastructure.Outbox;
using PatientPortal.Tests.Support;

namespace PatientPortal.Tests.Api;

/// <summary>PUT (move / update) and DELETE (idempotent cancellation) of appointments.</summary>
public sealed class AppointmentManagementTests(PortalApiFactory factory) : IClassFixture<PortalApiFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static string Appointment(Guid id) => $"/api/v1/appointments/{id}";

    private static string Update(Guid slotId, string mode, string reason = "Consultation de suivi") =>
        $$"""{"slotId":"{{slotId}}","reason":"{{reason}}","mode":"{{mode}}"}""";

    private async Task<(Guid Id, string ETag)> BookAsync(HttpClient client, Guid patientId, Guid slotId)
    {
        var response = await client.PostJsonAsync(
            $"/api/v1/patients/{patientId}/appointments", $$"""{"slotId":"{{slotId}}","reason":"Suivi"}""", Guid.NewGuid().ToString());
        var body = await ApiAssert.JsonBody(response, HttpStatusCode.Created, "Appointment");
        return (Guid.Parse(body.GetProperty("id").GetString()!), response.ETag()!);
    }

    private async Task<SlotStatus> SlotStatusAsync(Guid slotId)
    {
        await using var db = factory.CreateDbContext();
        return (await db.Slots.SingleAsync(s => s.Id == slotId, Ct)).Status;
    }

    [Fact]
    public async Task Moving_an_appointment_frees_the_old_slot_and_books_the_new_one()
    {
        var client = factory.ClientFor(TestUser.Patient(SeedIds.Ahmed));
        var (id, etag) = await BookAsync(client, SeedIds.Ahmed, SeedIds.FreeSlotBelhadjInPerson);

        var response = await client.SendJsonAsync(HttpMethod.Put, Appointment(id), Update(SeedIds.FreeSlotBelhadjTele, "TELECONSULTATION"), etag);

        var body = await ApiAssert.JsonBody(response, HttpStatusCode.OK, "Appointment");
        Assert.Equal("\"2\"", response.ETag());
        Assert.Equal(SeedIds.FreeSlotBelhadjTele.ToString(), body.GetProperty("slotId").GetString());
        Assert.Equal("TELECONSULTATION", body.GetProperty("mode").GetString());
        Assert.Equal(SlotStatus.Free, await SlotStatusAsync(SeedIds.FreeSlotBelhadjInPerson));
        Assert.Equal(SlotStatus.Booked, await SlotStatusAsync(SeedIds.FreeSlotBelhadjTele));

        // R20: the move reaches the dashboard through the outbox (same transaction as the slot change).
        await using var db = factory.CreateDbContext();
        var moves = await db.OutboxMessages.Where(m => m.Type == OutboxMessageFactory.AppointmentRescheduledType).ToListAsync(Ct);
        var move = Assert.Single(moves, m => m.Payload.Contains(id.ToString()));
        var booking = await db.OutboxMessages.SingleAsync(m => m.Type == OutboxMessageFactory.AppointmentBookedType && m.Payload.Contains(id.ToString()), Ct);
        Assert.Equal(OutboxMessageFactory.AppointmentsTopic, move.Topic);
        Assert.Equal(SeedIds.Ahmed.ToString(), move.MessageKey);
        Assert.Equal(booking.CorrelationId, move.CorrelationId);
        var payload = JsonDocument.Parse(move.Payload).RootElement;
        Assert.Equal(SeedIds.FreeSlotBelhadjTele.ToString(), payload.GetProperty("slotId").GetString());
        Assert.Equal(SeedIds.FreeSlotBelhadjInPerson.ToString(), payload.GetProperty("previousSlotId").GetString());
        Assert.Equal("patient", payload.GetProperty("rescheduledBy").GetString());
    }

    [Fact]
    public async Task Updating_only_the_reason_publishes_no_reschedule_event()
    {
        var client = factory.ClientFor(TestUser.Patient(SeedIds.Youssef));
        var (id, etag) = await BookAsync(client, SeedIds.Youssef, SeedIds.Slot(6));

        var response = await client.SendJsonAsync(HttpMethod.Put, Appointment(id), Update(SeedIds.Slot(6), "TELECONSULTATION", "Motif précisé"), etag);

        await ApiAssert.JsonBody(response, HttpStatusCode.OK, "Appointment");
        await using var db = factory.CreateDbContext();
        Assert.False(await db.OutboxMessages.AnyAsync(m => m.Type == OutboxMessageFactory.AppointmentRescheduledType && m.Payload.Contains(id.ToString()), Ct));
    }

    [Fact]
    public async Task Put_needs_a_current_if_match()
    {
        var client = factory.ClientFor(TestUser.Medecin);
        var update = Update(SeedIds.SlotBookedByAhmed, "IN_PERSON", "Nouveau motif");

        await ApiAssert.Problem(await client.SendJsonAsync(HttpMethod.Put, Appointment(SeedIds.AhmedAppointment), update, ifMatch: null), HttpStatusCode.PreconditionRequired, "PRECONDITION_REQUIRED");
        await ApiAssert.Problem(await client.SendJsonAsync(HttpMethod.Put, Appointment(SeedIds.AhmedAppointment), update, "\"7\""), HttpStatusCode.PreconditionFailed, "PRECONDITION_FAILED");
        var ok = await client.SendJsonAsync(HttpMethod.Put, Appointment(SeedIds.AhmedAppointment), update, "\"1\"");
        var body = await ApiAssert.JsonBody(ok, HttpStatusCode.OK, "Appointment");
        Assert.Equal("Nouveau motif", body.GetProperty("reason").GetString());
    }

    [Fact]
    public async Task Moving_to_a_taken_slot_is_409_and_keeps_the_appointment()
    {
        var client = factory.ClientFor(TestUser.Medecin);
        var (id, etag) = await BookAsync(client, SeedIds.Youssef, SeedIds.FreeSlotBelhadjJ2);

        var response = await client.SendJsonAsync(HttpMethod.Put, Appointment(id), Update(SeedIds.SlotBookedByAhmed, "IN_PERSON"), etag);

        await ApiAssert.Problem(response, HttpStatusCode.Conflict, "SLOT_UNAVAILABLE");
        var after = await ApiAssert.JsonBody(await client.GetPathAsync(Appointment(id)), HttpStatusCode.OK, "Appointment");
        Assert.Equal(SeedIds.FreeSlotBelhadjJ2.ToString(), after.GetProperty("slotId").GetString());
        Assert.Equal(SlotStatus.Booked, await SlotStatusAsync(SeedIds.FreeSlotBelhadjJ2));
    }

    [Fact]
    public async Task A_completed_appointment_is_not_modifiable_nor_cancellable()
    {
        var client = factory.ClientFor(TestUser.Admin);

        var put = await client.SendJsonAsync(HttpMethod.Put, Appointment(SeedIds.MohamedCompletedAppointment), Update(SeedIds.Slot(7), "IN_PERSON"), "*");
        var delete = await client.DeletePathAsync(Appointment(SeedIds.MohamedCompletedAppointment));

        await ApiAssert.Problem(put, HttpStatusCode.Conflict, "APPOINTMENT_NOT_MODIFIABLE");
        await ApiAssert.Problem(delete, HttpStatusCode.Conflict, "APPOINTMENT_NOT_CANCELLABLE");
    }

    [Fact]
    public async Task Cancelling_is_idempotent_frees_the_slot_and_publishes_one_event()
    {
        var patient = factory.ClientFor(TestUser.Patient(SeedIds.Leila));
        var (id, _) = await BookAsync(patient, SeedIds.Leila, SeedIds.FreeSlotDridi);

        var first = await patient.DeletePathAsync($"{Appointment(id)}?reason=Emp%C3%AAchement");
        var second = await patient.DeletePathAsync(Appointment(id));

        Assert.Equal(HttpStatusCode.NoContent, first.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, second.StatusCode);
        Assert.Equal(SlotStatus.Free, await SlotStatusAsync(SeedIds.FreeSlotDridi));
        var body = await ApiAssert.JsonBody(await patient.GetPathAsync(Appointment(id)), HttpStatusCode.OK, "Appointment");
        Assert.Equal("CANCELLED", body.GetProperty("status").GetString());
        Assert.Equal("Empêchement", body.GetProperty("cancellationReason").GetString());

        await using var db = factory.CreateDbContext();
        var cancellations = await db.OutboxMessages.Where(m => m.Type == OutboxMessageFactory.AppointmentCancelledType).ToListAsync(Ct);
        var cancellation = Assert.Single(cancellations, m => m.Payload.Contains(id.ToString()));
        var booking = await db.OutboxMessages.SingleAsync(m => m.Type == OutboxMessageFactory.AppointmentBookedType && m.Payload.Contains(id.ToString()), Ct);
        Assert.Equal(booking.CorrelationId, cancellation.CorrelationId); // derived event keeps the chain's correlationid
        Assert.Equal("patient", JsonDocument.Parse(cancellation.Payload).RootElement.GetProperty("cancelledBy").GetString());
    }

    [Fact]
    public async Task The_orchestrator_may_cancel_as_a_compensation_but_patients_only_their_own()
    {
        var other = await factory.ClientFor(TestUser.Patient(SeedIds.Ahmed)).DeletePathAsync(Appointment(SeedIds.FatmaAppointment));
        var orchestrator = await factory.ClientFor(TestUser.Orchestrator).DeletePathAsync(Appointment(SeedIds.FatmaAppointment));

        await ApiAssert.Problem(other, HttpStatusCode.Forbidden, "FORBIDDEN");
        Assert.Equal(HttpStatusCode.NoContent, orchestrator.StatusCode);
    }

    [Fact]
    public async Task Unknown_appointments_and_overlong_reasons_are_rejected()
    {
        var client = factory.ClientFor(TestUser.Admin);

        await ApiAssert.Problem(await client.DeletePathAsync(Appointment(Guid.CreateVersion7())), HttpStatusCode.NotFound, "NOT_FOUND");
        await ApiAssert.Problem(await client.DeletePathAsync($"{Appointment(SeedIds.AhmedAppointment)}?reason={new string('x', 501)}"), HttpStatusCode.BadRequest, "VALIDATION_ERROR");
        await ApiAssert.Problem(
            await client.SendJsonAsync(HttpMethod.Put, Appointment(SeedIds.AhmedAppointment), """{"slotId":"0190a000-0000-7000-8002-000000000001","reason":"x"}""", "*"),
            HttpStatusCode.BadRequest, "VALIDATION_ERROR");
    }
}
