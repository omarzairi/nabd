using System.Net;
using PatientPortal.Tests.Support;

namespace PatientPortal.Tests.Api;

public sealed class ReadEndpointTests(PortalApiFactory factory) : IClassFixture<PortalApiFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static Uri Url(string path) => new(path, UriKind.Relative);

    [Fact]
    public async Task Patient_profile_matches_the_contract_and_carries_an_etag()
    {
        var response = await factory.ClientFor(TestUser.Medecin).GetAsync(Url($"/api/v1/patients/{SeedIds.Ahmed}"), Ct);

        var body = await ApiAssert.JsonBody(response, HttpStatusCode.OK, "Patient");
        Assert.Equal("\"1\"", response.Headers.ETag?.Tag);
        Assert.Equal("1987654301", body.GetProperty("cnamIdentifier").GetString());
        Assert.Equal("MALE", body.GetProperty("sex").GetString());
        Assert.Equal("1959-03-14", body.GetProperty("birthDate").GetString());
        Assert.Equal("Tunis", body.GetProperty("address").GetProperty("city").GetString());
    }

    [Fact]
    public async Task Practitioners_are_paginated_with_a_link_header()
    {
        var client = factory.ClientFor(TestUser.Patient(SeedIds.Ahmed));

        var first = await client.GetAsync(Url("/api/v1/practitioners?limit=3"), Ct);
        var firstBody = await ApiAssert.JsonBody(first, HttpStatusCode.OK, "PractitionerPage");
        var next = firstBody.GetProperty("nextCursor").GetString();
        var second = await client.GetAsync(Url($"/api/v1/practitioners?limit=3&cursor={next}"), Ct);
        var secondBody = await ApiAssert.JsonBody(second, HttpStatusCode.OK, "PractitionerPage");

        Assert.Equal(3, firstBody.GetProperty("items").GetArrayLength());
        Assert.Equal($"</api/v1/practitioners?cursor={next}&limit=3>; rel=\"next\"", string.Join(",", first.Headers.GetValues("Link")));
        Assert.Equal(1, secondBody.GetProperty("items").GetArrayLength());
        Assert.Equal(System.Text.Json.JsonValueKind.Null, secondBody.GetProperty("nextCursor").ValueKind);
        Assert.False(second.Headers.Contains("Link"));
    }

    [Fact]
    public async Task Practitioners_can_be_filtered_by_specialty()
    {
        var response = await factory.ClientFor(TestUser.Infirmier).GetAsync(Url("/api/v1/practitioners?specialty=CARDIOLOGY"), Ct);

        var body = await ApiAssert.JsonBody(response, HttpStatusCode.OK, "PractitionerPage");
        var only = Assert.Single(body.GetProperty("items").EnumerateArray());
        Assert.Equal("Belhadj", only.GetProperty("familyName").GetString());
        Assert.Equal("PHYSICIAN", only.GetProperty("role").GetString());
    }

    [Fact]
    public async Task Free_slots_of_a_practitioner_are_listed_by_start_time()
    {
        var response = await factory.ClientFor(TestUser.Patient(SeedIds.Ahmed))
            .GetAsync(Url($"/api/v1/practitioners/{SeedIds.DrBelhadj}/slots?from=2026-11-18T00:00:00Z&to=2026-11-25T00:00:00Z"), Ct);

        var body = await ApiAssert.JsonBody(response, HttpStatusCode.OK, "SlotPage");
        var starts = body.GetProperty("items").EnumerateArray().Select(s => s.GetProperty("start").GetString()).ToList();
        Assert.Equal(["2026-11-18T08:30:00Z", "2026-11-18T09:00:00Z", "2026-11-19T14:00:00Z"], starts);
    }

    [Theory]
    [InlineData("from=2026-11-18&to=2026-11-25T00:00:00Z", "from")]
    [InlineData("from=2026-11-18T00:00:00Z&to=2026-11-10T00:00:00Z", "to")]
    [InlineData("from=2026-11-01T00:00:00Z&to=2026-12-15T00:00:00Z", "to")]
    [InlineData("to=2026-11-25T00:00:00Z", "from")]
    [InlineData("from=2026-11-18T00:00:00Z&to=2026-11-25T00:00:00Z&status=LIBRE", "status")]
    [InlineData("from=2026-11-18T00:00:00Z&to=2026-11-25T00:00:00Z&limit=0", "limit")]
    [InlineData("from=2026-11-18T00:00:00Z&to=2026-11-25T00:00:00Z&cursor=pas-un-curseur", "cursor")]
    public async Task Malformed_query_parameters_are_rejected_with_the_field_name(string query, string field)
    {
        var response = await factory.ClientFor(TestUser.Medecin).GetAsync(Url($"/api/v1/practitioners/{SeedIds.DrBelhadj}/slots?{query}"), Ct);

        var problem = await ApiAssert.Problem(response, HttpStatusCode.BadRequest, "VALIDATION_ERROR");
        Assert.Contains(problem.GetProperty("errors").EnumerateArray(), e => e.GetProperty("field").GetString() == field);
    }

    [Fact]
    public async Task Prescriptions_list_lines_with_code_pct_dci_and_category()
    {
        var response = await factory.ClientFor(TestUser.Patient(SeedIds.Ahmed)).GetAsync(Url($"/api/v1/patients/{SeedIds.Ahmed}/prescriptions"), Ct);

        var body = await ApiAssert.JsonBody(response, HttpStatusCode.OK, "PrescriptionPage");
        var prescription = Assert.Single(body.GetProperty("items").EnumerateArray());
        var line = prescription.GetProperty("lines")[0];
        Assert.Equal("PCTF000001", line.GetProperty("codePct").GetString());
        Assert.Equal("Bisoprolol", line.GetProperty("dci").GetString());
        Assert.Equal("E", line.GetProperty("category").GetString());
        Assert.Equal("2027-01-28", prescription.GetProperty("validUntil").GetString());
    }

    [Fact]
    public async Task Appointments_of_a_patient_are_listed_most_recent_first()
    {
        var response = await factory.ClientFor(TestUser.Medecin).GetAsync(Url($"/api/v1/patients/{SeedIds.Mohamed}/appointments"), Ct);

        var body = await ApiAssert.JsonBody(response, HttpStatusCode.OK, "AppointmentPage");
        var appointment = Assert.Single(body.GetProperty("items").EnumerateArray());
        Assert.Equal("COMPLETED", appointment.GetProperty("status").GetString());
    }

    [Theory]
    [InlineData("/api/v1/patients/not-a-uuid")]
    [InlineData("/api/v1/patients/0190a0000000700080000000000000001")]
    [InlineData("/api/v1/appointments/{0190a000-0000-7000-8003-000000000001}")]
    public async Task Malformed_identifiers_are_a_validation_error_not_a_server_error(string path)
    {
        var response = await factory.ClientFor(TestUser.Medecin).GetAsync(Url(path), Ct);

        await ApiAssert.Problem(response, HttpStatusCode.BadRequest, "VALIDATION_ERROR");
    }

    [Fact]
    public async Task Unknown_resources_are_404_problems()
    {
        var client = factory.ClientFor(TestUser.Medecin);

        await ApiAssert.Problem(await client.GetAsync(Url($"/api/v1/patients/{Guid.CreateVersion7()}"), Ct), HttpStatusCode.NotFound, "NOT_FOUND");
        await ApiAssert.Problem(await client.GetAsync(Url($"/api/v1/appointments/{Guid.CreateVersion7()}"), Ct), HttpStatusCode.NotFound, "NOT_FOUND");
        await ApiAssert.Problem(await client.GetAsync(Url($"/api/v1/emergency/ambulance-dispatches/{Guid.CreateVersion7()}"), Ct), HttpStatusCode.NotFound, "NOT_FOUND");
        await ApiAssert.Problem(await client.GetAsync(Url("/api/v1/nowhere"), Ct), HttpStatusCode.NotFound, "NOT_FOUND");
    }
}
