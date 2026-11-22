using System.Net;
using PatientPortal.Tests.Support;

namespace PatientPortal.Tests.Api;

/// <summary>Review Focus #2 — OWASP API1 (BOLA): a patient only reaches their own data; caregivers read everything.</summary>
public sealed class PatientAccessTests(PortalApiFactory factory) : IClassFixture<PortalApiFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static Uri Url(string path) => new(path, UriKind.Relative);

    [Fact]
    public async Task Patient_token_for_patient_1_on_patient_2_is_403_problem_json()
    {
        var response = await factory.ClientFor(TestUser.Patient(SeedIds.Ahmed)).GetAsync(Url($"/api/v1/patients/{SeedIds.Fatma}"), Ct);

        var problem = await ApiAssert.Problem(response, HttpStatusCode.Forbidden, "FORBIDDEN");
        Assert.Equal("https://nabd.tn/problems/forbidden", problem.GetProperty("type").GetString());
        Assert.Equal("Vous ne pouvez accéder qu'à vos propres données.", problem.GetProperty("detail").GetString());
    }

    [Fact]
    public async Task Medecin_token_reads_patient_2()
    {
        var response = await factory.ClientFor(TestUser.Medecin).GetAsync(Url($"/api/v1/patients/{SeedIds.Fatma}"), Ct);

        await ApiAssert.JsonBody(response, HttpStatusCode.OK, "Patient");
    }

    [Fact]
    public async Task Patient_reads_own_profile()
    {
        var response = await factory.ClientFor(TestUser.Patient(SeedIds.Ahmed)).GetAsync(Url($"/api/v1/patients/{SeedIds.Ahmed}"), Ct);

        await ApiAssert.JsonBody(response, HttpStatusCode.OK, "Patient");
    }

    [Theory]
    [InlineData("/api/v1/patients/{0}/appointments")]
    [InlineData("/api/v1/patients/{0}/prescriptions")]
    public async Task Patient_cannot_list_another_patients_records(string template)
    {
        var response = await factory.ClientFor(TestUser.Patient(SeedIds.Ahmed)).GetAsync(Url(string.Format(System.Globalization.CultureInfo.InvariantCulture, template, SeedIds.Fatma)), Ct);

        await ApiAssert.Problem(response, HttpStatusCode.Forbidden, "FORBIDDEN");
    }

    [Fact]
    public async Task Patient_cannot_read_another_patients_appointment_by_id()
    {
        var response = await factory.ClientFor(TestUser.Patient(SeedIds.Ahmed)).GetAsync(Url($"/api/v1/appointments/{SeedIds.FatmaAppointment}"), Ct);

        await ApiAssert.Problem(response, HttpStatusCode.Forbidden, "FORBIDDEN");
    }

    [Fact]
    public async Task A_patient_token_without_patient_id_claim_reaches_nobody()
    {
        var response = await factory.ClientFor(new TestUser("anonymous-patient", ["patient"])).GetAsync(Url($"/api/v1/patients/{SeedIds.Ahmed}"), Ct);

        await ApiAssert.Problem(response, HttpStatusCode.Forbidden, "FORBIDDEN");
    }

    [Fact]
    public async Task Patients_cannot_read_ambulance_dispatches()
    {
        var response = await factory.ClientFor(TestUser.Patient(SeedIds.Ahmed)).GetAsync(Url($"/api/v1/emergency/ambulance-dispatches/{Guid.CreateVersion7()}"), Ct);

        await ApiAssert.Problem(response, HttpStatusCode.Forbidden, "FORBIDDEN");
    }
}
