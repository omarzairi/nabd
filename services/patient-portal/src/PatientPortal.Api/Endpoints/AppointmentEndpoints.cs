using PatientPortal.Api.Contract;
using PatientPortal.Api.Http;
using PatientPortal.Api.Security;
using PatientPortal.Domain.Application;
using PatientPortal.Domain.Scheduling;
using PatientPortal.Infrastructure.Serialization;

namespace PatientPortal.Api.Endpoints;

/// <summary>Appointment write operations (tag Rendez-vous).</summary>
public static class AppointmentEndpoints
{
    public static RouteGroupBuilder MapAppointmentEndpoints(this RouteGroupBuilder api)
    {
        api.MapPost("/patients/{patientId}/appointments", async (
            string patientId, HttpContext http, ContractSchemas contract, AppointmentService appointments, CancellationToken ct) =>
        {
            var id = RequestParsing.Uuid(patientId, "patientId");
            http.Actor().EnsureCanAccessPatient(id);
            var body = await RequestBody.ReadAsync(http, contract, "AppointmentCreate");
            var appointment = await appointments.BookAsync(
                http.Actor(),
                id,
                Guid.Parse(body.RequiredString("slotId")),
                body.RequiredString("reason"),
                OptionalMode(body.OptionalString("mode")),
                ct);
            return CreatedResource.Of(LocationOf(appointment), ETags.Format(appointment.Version), AppointmentRepresentation.From(appointment));
        }).Implements("bookAppointment", StatusCodes.Status201Created)
            .RequireRoles(PortalAuthorization.CareRoles)
            .AddEndpointFilter<IdempotencyFilter>();

        api.MapPut("/appointments/{appointmentId}", async (
            string appointmentId, HttpContext http, ContractSchemas contract, AppointmentService appointments, CancellationToken ct) =>
        {
            var id = RequestParsing.Uuid(appointmentId, "appointmentId");
            var precondition = ETags.RequireIfMatch(http.Request);
            var body = await RequestBody.ReadAsync(http, contract, "AppointmentUpdate");
            var appointment = await appointments.UpdateAsync(
                http.Actor(),
                id,
                precondition,
                Guid.Parse(body.RequiredString("slotId")),
                body.RequiredString("reason"),
                ContractNames<ConsultationMode>.Parse(body.RequiredString("mode")),
                ct);
            http.Response.Headers.ETag = ETags.Format(appointment.Version);
            return ReadEndpoints.Ok(AppointmentRepresentation.From(appointment));
        }).Implements("updateAppointment").RequireRoles(PortalAuthorization.CareRoles);

        api.MapDelete("/appointments/{appointmentId}", async (
            string appointmentId, HttpContext http, AppointmentService appointments, CancellationToken ct) =>
        {
            var id = RequestParsing.Uuid(appointmentId, "appointmentId");
            var reason = RequestParsing.OnlyOne(http.Request.Query["reason"], "reason");
            if (reason is { Length: > MaxReasonLength })
            {
                throw new RequestValidationException("reason", $"ne doit pas dépasser {MaxReasonLength} caractères");
            }

            await appointments.CancelAsync(http.Actor(), id, string.IsNullOrWhiteSpace(reason) ? null : reason, ct);
            return Results.NoContent();
        }).Implements("cancelAppointment", StatusCodes.Status204NoContent).RequireRoles(PortalAuthorization.AllRoles);

        return api;
    }

    private const int MaxReasonLength = 500;

    internal static string LocationOf(Appointment appointment) => $"{PortalApi.BasePath}/appointments/{appointment.Id}";

    internal static ConsultationMode? OptionalMode(string? value) =>
        value is null ? null : ContractNames<ConsultationMode>.Parse(value);
}
