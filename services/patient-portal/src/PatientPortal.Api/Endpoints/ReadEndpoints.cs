using PatientPortal.Api.Http;
using PatientPortal.Api.Security;
using PatientPortal.Domain.Application;
using PatientPortal.Domain.Practitioners;
using PatientPortal.Domain.Prescriptions;
using PatientPortal.Domain.Scheduling;
using PatientPortal.Infrastructure.Serialization;

namespace PatientPortal.Api.Endpoints;

/// <summary>Read operations of the contract (tags Patients, Praticiens, Rendez-vous, Ordonnances, Urgences).</summary>
public static class ReadEndpoints
{
    private const int MaxSlotRangeDays = 31;

    public static RouteGroupBuilder MapReadEndpoints(this RouteGroupBuilder api)
    {
        api.MapGet("/patients/{patientId}", async (string patientId, HttpContext http, PortalReadService reads, CancellationToken ct) =>
        {
            var patient = await reads.GetPatientAsync(http.Actor(), RequestParsing.Uuid(patientId, "patientId"), ct);
            http.Response.Headers.ETag = ETags.Format(patient.Version);
            return Ok(PatientRepresentation.From(patient));
        }).Implements("getPatient").RequireRoles(PortalAuthorization.AllRoles);

        api.MapGet("/practitioners", async (HttpContext http, PortalReadService reads, CancellationToken ct) =>
        {
            var specialty = RequestParsing.OptionalEnum<Specialty>(http.Request.Query["specialty"], "specialty");
            var request = Paging.Read(http.Request);
            var page = await reads.ListPractitionersAsync(specialty, request, ct);
            return Ok(new PageRepresentation<PractitionerRepresentation>(
                page.Items.Select(PractitionerRepresentation.From).ToList(), Paging.Next(http, request, page)));
        }).Implements("listPractitioners").RequireRoles(PortalAuthorization.AllRoles);

        api.MapGet("/practitioners/{practitionerId}/slots", async (string practitionerId, HttpContext http, PortalReadService reads, CancellationToken ct) =>
        {
            var id = RequestParsing.Uuid(practitionerId, "practitionerId");
            var query = http.Request.Query;
            var from = RequestParsing.DateTime(RequestParsing.OnlyOne(query["from"], "from"), "from");
            var to = RequestParsing.DateTime(RequestParsing.OnlyOne(query["to"], "to"), "to");
            if (to <= from || to - from > TimeSpan.FromDays(MaxSlotRangeDays))
            {
                throw new RequestValidationException("to", $"doit être postérieur à from, sur {MaxSlotRangeDays} jours au plus");
            }

            var status = RequestParsing.OptionalEnum<SlotStatus>(query["status"], "status") ?? SlotStatus.Free;
            var request = Paging.Read(http.Request);
            var page = await reads.ListSlotsAsync(id, from, to, status, request, ct);
            return Ok(new PageRepresentation<SlotRepresentation>(page.Items.Select(SlotRepresentation.From).ToList(), Paging.Next(http, request, page)));
        }).Implements("listPractitionerSlots").RequireRoles(PortalAuthorization.AllRoles);

        api.MapGet("/patients/{patientId}/appointments", async (string patientId, HttpContext http, PortalReadService reads, CancellationToken ct) =>
        {
            var id = RequestParsing.Uuid(patientId, "patientId");
            var query = http.Request.Query;
            var status = RequestParsing.OptionalEnum<AppointmentStatus>(query["status"], "status");
            var from = RequestParsing.OptionalDateTime(query["from"], "from");
            var to = RequestParsing.OptionalDateTime(query["to"], "to");
            var request = Paging.Read(http.Request);
            var page = await reads.ListAppointmentsAsync(http.Actor(), id, status, from, to, request, ct);
            return Ok(new PageRepresentation<AppointmentRepresentation>(
                page.Items.Select(AppointmentRepresentation.From).ToList(), Paging.Next(http, request, page)));
        }).Implements("listPatientAppointments").RequireRoles(PortalAuthorization.AllRoles);

        api.MapGet("/appointments/{appointmentId}", async (string appointmentId, HttpContext http, PortalReadService reads, CancellationToken ct) =>
        {
            var appointment = await reads.GetAppointmentAsync(http.Actor(), RequestParsing.Uuid(appointmentId, "appointmentId"), ct);
            http.Response.Headers.ETag = ETags.Format(appointment.Version);
            return Ok(AppointmentRepresentation.From(appointment));
        }).Implements("getAppointment").RequireRoles(PortalAuthorization.AllRoles);

        api.MapGet("/patients/{patientId}/prescriptions", async (string patientId, HttpContext http, PortalReadService reads, CancellationToken ct) =>
        {
            var id = RequestParsing.Uuid(patientId, "patientId");
            var status = RequestParsing.OptionalEnum<PrescriptionStatus>(http.Request.Query["status"], "status");
            var request = Paging.Read(http.Request);
            var page = await reads.ListPrescriptionsAsync(http.Actor(), id, status, request, ct);
            return Ok(new PageRepresentation<PrescriptionRepresentation>(
                page.Items.Select(PrescriptionRepresentation.From).ToList(), Paging.Next(http, request, page)));
        }).Implements("listPatientPrescriptions").RequireRoles(PortalAuthorization.AllRoles);

        api.MapGet("/emergency/ambulance-dispatches/{dispatchId}", async (string dispatchId, PortalReadService reads, CancellationToken ct) =>
        {
            var dispatch = await reads.GetDispatchAsync(RequestParsing.Uuid(dispatchId, "dispatchId"), ct);
            return Ok(AmbulanceDispatchRepresentation.From(dispatch));
        }).Implements("getAmbulanceDispatch").RequireEmergencyAccess(Actor.MedecinRole, Actor.InfirmierRole, Actor.AdminRole, Actor.ServiceRole);

        return api;
    }

    internal static IResult Ok<T>(T body) => Results.Json(body, PortalJson.Options);
}
