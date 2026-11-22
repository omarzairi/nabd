using System.Text.Json;
using Json.Schema;
using Microsoft.EntityFrameworkCore;
using PatientPortal.Infrastructure.Outbox;
using PatientPortal.Tests.Support;

namespace PatientPortal.Tests.Contract;

/// <summary>Every event the portal writes to its outbox validates against contracts/jsonschema (AsyncAPI payloads).</summary>
public sealed class EventPayloadContractTests(PortalApiFactory factory) : IClassFixture<PortalApiFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly Lazy<BuildOptions> Schemas = new(() =>
    {
        var options = new BuildOptions { SchemaRegistry = new SchemaRegistry() };
        _ = JsonSchema.FromText(File.ReadAllText(TestPaths.JsonSchema("common.schema.json")), options);
        return options;
    });

    private static readonly EvaluationOptions Evaluation = new() { OutputFormat = OutputFormat.List, RequireFormatValidation = true };

    [Fact]
    public async Task Outbox_payloads_and_envelopes_match_the_event_contracts()
    {
        await ProduceOneEventOfEachTypeAsync();

        await using var db = factory.CreateDbContext();
        var messages = await db.OutboxMessages.ToListAsync(Ct);
        Assert.Equal(
            [OutboxMessageFactory.AmbulanceCancelledType, OutboxMessageFactory.AmbulanceDispatchedType, OutboxMessageFactory.AppointmentBookedType, OutboxMessageFactory.AppointmentCancelledType, OutboxMessageFactory.AppointmentRescheduledType],
            messages.Select(m => m.Type).Distinct().Order(StringComparer.Ordinal));

        foreach (var message in messages)
        {
            var schemaFile = message.Type["tn.nabd.".Length..] + ".schema.json"; // tn.nabd.portal.appointment.booked.v1 → portal.appointment.booked.v1.schema.json
            var schema = JsonSchema.FromText(File.ReadAllText(TestPaths.JsonSchema(schemaFile)), Schemas.Value);
            var result = schema.Evaluate(JsonDocument.Parse(message.Payload).RootElement, Evaluation);
            Assert.True(result.IsValid, $"{message.Type} payload violates {schemaFile}: {message.Payload}");

            Assert.Equal(message.Type.Contains("ambulance", StringComparison.Ordinal) ? OutboxMessageFactory.DispatchesTopic : OutboxMessageFactory.AppointmentsTopic, message.Topic);
            Assert.Matches(@"^tn\.nabd\.[a-z0-9-]+(\.[a-z0-9-]+)+\.v[0-9]+$", message.Type);
            Assert.Equal(message.MessageKey, message.Subject);
            Assert.True(Guid.TryParse(message.CorrelationId, out _));
        }
    }

    private async Task ProduceOneEventOfEachTypeAsync()
    {
        var patient = factory.ClientFor(TestUser.Patient(SeedIds.Ahmed));
        var booked = await patient.PostJsonAsync(
            $"/api/v1/patients/{SeedIds.Ahmed}/appointments", $$"""{"slotId":"{{SeedIds.FreeSlotBelhadjInPerson}}","reason":"Suivi"}""", Guid.NewGuid().ToString());
        var appointmentId = JsonDocument.Parse(await booked.BodyAsync()).RootElement.GetProperty("id").GetString();
        var moved = await patient.SendJsonAsync(
            HttpMethod.Put, $"/api/v1/appointments/{appointmentId}", $$"""{"slotId":"{{SeedIds.FreeSlotBelhadjJ2}}","reason":"Suivi","mode":"IN_PERSON"}""", booked.ETag());
        Assert.True(moved.IsSuccessStatusCode, $"PUT move failed: {(int)moved.StatusCode}");
        await patient.DeletePathAsync($"/api/v1/appointments/{appointmentId}?reason=Empêchement");

        var orchestrator = factory.ClientFor(TestUser.Orchestrator);
        var interventionId = Guid.CreateVersion7();
        var dispatched = await orchestrator.PostJsonAsync(
            "/api/v1/emergency/ambulance-dispatches",
            $$"""{"patientId":"{{SeedIds.Ahmed}}","alertId":"{{interventionId}}","interventionId":"{{interventionId}}","priority":"P1","reason":"Infarctus suspecté"}""",
            $"{interventionId}:ambulance-dispatch");
        var dispatchId = JsonDocument.Parse(await dispatched.BodyAsync()).RootElement.GetProperty("id").GetString();
        await orchestrator.PostJsonAsync($"/api/v1/emergency/ambulance-dispatches/{dispatchId}/cancel", """{"reason":"Fausse alerte"}""");
    }
}
