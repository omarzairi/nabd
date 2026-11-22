using System.Text.Json;
using System.Text.Json.Nodes;
using PatientPortal.Api.Contract;
using PatientPortal.Api.Http;
using PatientPortal.Api.Security;
using PatientPortal.Domain.Application;
using PatientPortal.Domain.Patients;
using PatientPortal.Infrastructure.Serialization;

namespace PatientPortal.Api.Endpoints;

/// <summary>Patient write operations (tag Patients).</summary>
public static class PatientEndpoints
{
    public static RouteGroupBuilder MapPatientEndpoints(this RouteGroupBuilder api)
    {
        api.MapPatch("/patients/{patientId}", async (
            string patientId, HttpContext http, ContractSchemas contract, PatientProfileService profiles, CancellationToken ct) =>
        {
            var id = RequestParsing.Uuid(patientId, "patientId");
            var actor = http.Actor();
            actor.EnsureCanAccessPatient(id);
            var precondition = ETags.RequireIfMatch(http.Request);
            var patch = JsonNode.Parse((await RequestBody.ReadAsync(http, contract, "PatientPatch", RequestBody.MergePatchJson)).GetRawText());

            var patient = await profiles.UpdateContactAsync(actor, id, precondition, current => ApplyMergePatch(current, patch), ct);
            http.Response.Headers.ETag = ETags.Format(patient.Version);
            return ReadEndpoints.Ok(PatientRepresentation.From(patient));
        }).Implements("updatePatient").RequireRoles(Actor.PatientRole, Actor.AdminRole);

        return api;
    }

    /// <summary>RFC 7396 applied to the JSON view of the coordinates; the domain then validates the result.</summary>
    internal static ContactDetails ApplyMergePatch(ContactDetails current, JsonNode? patch)
    {
        var target = JsonSerializer.SerializeToNode(current, PortalJson.Options);
        var merged = JsonMergePatch.Apply(target, patch);
        return merged.Deserialize<ContactDetails>(PortalJson.Options)
            ?? throw new RequestValidationException("body", "doit être un objet JSON");
    }
}
