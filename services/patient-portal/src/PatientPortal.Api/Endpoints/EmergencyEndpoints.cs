using System.Text.Json;
using PatientPortal.Api.Contract;
using PatientPortal.Api.Http;
using PatientPortal.Api.Security;
using PatientPortal.Domain.Application;
using PatientPortal.Domain.Emergency;
using PatientPortal.Domain.Patients;
using PatientPortal.Domain.Practitioners;
using PatientPortal.Infrastructure.Serialization;

namespace PatientPortal.Api.Endpoints;

/// <summary>
/// Emergency resources (tag Urgences) called by the care orchestrator: saga steps <c>EMERGENCY_APPOINTMENT</c> and
/// <c>AMBULANCE_DISPATCH</c> with <c>Idempotency-Key = {interventionId}:{step}</c>, and their compensations.
/// </summary>
public static class EmergencyEndpoints
{
    public static RouteGroupBuilder MapEmergencyEndpoints(this RouteGroupBuilder api)
    {
        api.MapPost("/emergency/appointments", async (HttpContext http, ContractSchemas contract, EmergencyCareService emergencies, CancellationToken ct) =>
        {
            var body = await RequestBody.ReadAsync(http, contract, "EmergencyAppointmentRequest");
            var appointment = await emergencies.BookEmergencyAppointmentAsync(
                new EmergencyAppointmentCommand(
                    Id(body, "patientId"),
                    Id(body, "alertId"),
                    Id(body, "interventionId"),
                    body.OptionalString("practitionerId") is { } practitionerId ? Guid.Parse(practitionerId) : null,
                    body.OptionalString("specialty") is { } specialty ? ContractNames<Specialty>.Parse(specialty) : null,
                    AppointmentEndpoints.OptionalMode(body.OptionalString("mode")),
                    body.RequiredString("reason")),
                ct);
            return CreatedResource.Of(
                AppointmentEndpoints.LocationOf(appointment), ETags.Format(appointment.Version), AppointmentRepresentation.From(appointment));
        }).Implements("bookEmergencyAppointment", StatusCodes.Status201Created)
            .RequireEmergencyAccess(Actor.ServiceRole)
            .AddEndpointFilter<IdempotencyFilter>();

        api.MapPost("/emergency/ambulance-dispatches", async (HttpContext http, ContractSchemas contract, EmergencyCareService emergencies, CancellationToken ct) =>
        {
            var body = await RequestBody.ReadAsync(http, contract, "AmbulanceDispatchRequest");
            var dispatch = await emergencies.DispatchAsync(
                new AmbulanceDispatchCommand(
                    Id(body, "patientId"),
                    Id(body, "alertId"),
                    Id(body, "interventionId"),
                    ContractNames<DispatchPriority>.Parse(body.RequiredString("priority")),
                    body.RequiredString("reason"),
                    body.TryGetProperty("pickupAddress", out var pickup) ? pickup.Deserialize<Address>(PortalJson.Options) : null),
                ct);
            return CreatedResource.Of($"{PortalApi.BasePath}/emergency/ambulance-dispatches/{dispatch.Id}", null, AmbulanceDispatchRepresentation.From(dispatch));
        }).Implements("dispatchAmbulance", StatusCodes.Status201Created)
            .RequireEmergencyAccess(Actor.ServiceRole)
            .AddEndpointFilter<IdempotencyFilter>();

        // Natural idempotence (cancelling a cancelled dispatch returns it unchanged): no Idempotency-Key (contract).
        api.MapPost("/emergency/ambulance-dispatches/{dispatchId}/cancel", async (
            string dispatchId, HttpContext http, ContractSchemas contract, EmergencyCareService emergencies, CancellationToken ct) =>
        {
            var id = RequestParsing.Uuid(dispatchId, "dispatchId");
            var body = await RequestBody.ReadAsync(http, contract, "CancellationRequest");
            var dispatch = await emergencies.CancelDispatchAsync(id, body.RequiredString("reason"), ct);
            return ReadEndpoints.Ok(AmbulanceDispatchRepresentation.From(dispatch));
        }).Implements("cancelAmbulanceDispatch").RequireEmergencyAccess(Actor.ServiceRole, Actor.AdminRole);

        return api;
    }

    private static Guid Id(JsonElement body, string name) => Guid.Parse(body.RequiredString(name));
}
