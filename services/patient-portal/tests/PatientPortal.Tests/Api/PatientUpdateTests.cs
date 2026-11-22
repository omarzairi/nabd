using System.Net;
using PatientPortal.Tests.Support;

namespace PatientPortal.Tests.Api;

/// <summary>Brief step 3: PATCH /patients/{id} — JSON Merge Patch under optimistic concurrency (ETag / If-Match).</summary>
public sealed class PatientUpdateTests(PortalApiFactory factory) : IClassFixture<PortalApiFactory>
{
    private const string MergePatch = "application/merge-patch+json";

    private static string Profile(Guid patientId) => $"/api/v1/patients/{patientId}";

    private async Task<string> CurrentETagAsync(HttpClient client, Guid patientId) =>
        (await client.GetPathAsync(Profile(patientId))).ETag()!;

    [Fact]
    public async Task Patch_with_a_stale_if_match_is_412()
    {
        var client = factory.ClientFor(TestUser.Patient(SeedIds.Fatma));
        var etag = await CurrentETagAsync(client, SeedIds.Fatma);
        var first = await client.SendJsonAsync(HttpMethod.Patch, Profile(SeedIds.Fatma), """{"phone":"+21620000202"}""", etag, MergePatch);

        var stale = await client.SendJsonAsync(HttpMethod.Patch, Profile(SeedIds.Fatma), """{"phone":"+21620000303"}""", etag, MergePatch);

        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        await ApiAssert.Problem(stale, HttpStatusCode.PreconditionFailed, "PRECONDITION_FAILED");
        var after = await ApiAssert.JsonBody(await client.GetPathAsync(Profile(SeedIds.Fatma)), HttpStatusCode.OK, "Patient");
        Assert.Equal("+21620000202", after.GetProperty("phone").GetString());
    }

    [Fact]
    public async Task Patch_without_if_match_is_428()
    {
        var response = await factory.ClientFor(TestUser.Patient(SeedIds.Fatma))
            .SendJsonAsync(HttpMethod.Patch, Profile(SeedIds.Fatma), """{"phone":"+21620000404"}""", ifMatch: null, MergePatch);

        await ApiAssert.Problem(response, HttpStatusCode.PreconditionRequired, "PRECONDITION_REQUIRED");
    }

    [Fact]
    public async Task Patch_applies_merge_patch_semantics_and_returns_the_new_etag()
    {
        var client = factory.ClientFor(TestUser.Patient(SeedIds.Ahmed));
        var etag = await CurrentETagAsync(client, SeedIds.Ahmed);
        const string patch = """
            {
              "phone": "+21620000101",
              "email": null,
              "address": { "line": "14 rue de la Liberté", "city": "Tunis" },
              "emergencyContact": { "name": "Sonia Ben Salah", "relationship": "Épouse", "phone": "+21620000102" }
            }
            """;

        var response = await client.SendJsonAsync(HttpMethod.Patch, Profile(SeedIds.Ahmed), patch, etag, MergePatch);

        var body = await ApiAssert.JsonBody(response, HttpStatusCode.OK, "Patient");
        Assert.NotEqual(etag, response.ETag());
        Assert.Equal("+21620000101", body.GetProperty("phone").GetString());
        Assert.False(body.TryGetProperty("email", out _)); // null removes the member (RFC 7396)
        Assert.Equal("14 rue de la Liberté", body.GetProperty("address").GetProperty("line").GetString());
        Assert.Equal("1002", body.GetProperty("address").GetProperty("postalCode").GetString()); // nested merge keeps it
        Assert.Equal("+21620000102", body.GetProperty("emergencyContact").GetProperty("phone").GetString());
        Assert.Equal("1987654301", body.GetProperty("cnamIdentifier").GetString());
    }

    [Fact]
    public async Task If_match_star_matches_the_current_version()
    {
        var response = await factory.ClientFor(TestUser.Admin)
            .SendJsonAsync(HttpMethod.Patch, Profile(SeedIds.Mohamed), """{"preferredLanguage":"ar"}""", "*", MergePatch);

        var body = await ApiAssert.JsonBody(response, HttpStatusCode.OK, "Patient");
        Assert.Equal("ar", body.GetProperty("preferredLanguage").GetString());
    }

    [Theory]
    [InlineData("""{}""", "body")]
    [InlineData("""{"cnamIdentifier":"1987654399"}""", "cnamIdentifier")]
    [InlineData("""{"givenName":"Autre"}""", "givenName")]
    [InlineData("""{"phone":"0021620000101"}""", "phone")]
    [InlineData("""{"email":"pas-un-email"}""", "email")]
    [InlineData("""{"preferredLanguage":null}""", "preferredLanguage")]
    [InlineData("""{"address":{"city":"Tunis"}}""", "address.line")]
    [InlineData("""{"address":{"line":"1 rue X","city":"Tunis","postalCode":"10020"}}""", "address.postalCode")]
    public async Task Patches_outside_the_contract_are_400(string patch, string field)
    {
        var response = await factory.ClientFor(TestUser.Admin)
            .SendJsonAsync(HttpMethod.Patch, Profile(SeedIds.Youssef), patch, "*", MergePatch);

        var problem = await ApiAssert.Problem(response, HttpStatusCode.BadRequest, "VALIDATION_ERROR");
        Assert.Contains(problem.GetProperty("errors").EnumerateArray(), e => e.GetProperty("field").GetString() == field);
    }

    [Fact]
    public async Task Patch_requires_the_merge_patch_media_type()
    {
        var response = await factory.ClientFor(TestUser.Admin)
            .SendJsonAsync(HttpMethod.Patch, Profile(SeedIds.Youssef), """{"phone":"+21620000505"}""", "*", "application/json");

        await ApiAssert.Problem(response, HttpStatusCode.UnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE");
    }

    [Fact]
    public async Task Only_the_patient_and_admins_may_patch_and_a_patient_only_their_own_profile()
    {
        var otherPatient = await factory.ClientFor(TestUser.Patient(SeedIds.Ahmed))
            .SendJsonAsync(HttpMethod.Patch, Profile(SeedIds.Leila), """{"phone":"+21620000606"}""", "*", MergePatch);
        var medecin = await factory.ClientFor(TestUser.Medecin)
            .SendJsonAsync(HttpMethod.Patch, Profile(SeedIds.Leila), """{"phone":"+21620000606"}""", "*", MergePatch);

        await ApiAssert.Problem(otherPatient, HttpStatusCode.Forbidden, "FORBIDDEN");
        await ApiAssert.Problem(medecin, HttpStatusCode.Forbidden, "FORBIDDEN");
    }

    [Fact]
    public async Task Patching_an_unknown_patient_is_404()
    {
        var response = await factory.ClientFor(TestUser.Admin)
            .SendJsonAsync(HttpMethod.Patch, Profile(Guid.CreateVersion7()), """{"phone":"+21620000707"}""", "*", MergePatch);

        await ApiAssert.Problem(response, HttpStatusCode.NotFound, "NOT_FOUND");
    }
}
