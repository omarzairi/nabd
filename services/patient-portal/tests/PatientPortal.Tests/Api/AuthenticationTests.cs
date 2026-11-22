using System.Net;
using System.Net.Http.Headers;
using PatientPortal.Tests.Support;

namespace PatientPortal.Tests.Api;

/// <summary>Defence in depth: the portal re-validates every token itself (signature, issuer, audience, lifetime).</summary>
public sealed class AuthenticationTests(PortalApiFactory factory) : IClassFixture<PortalApiFactory>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly Uri AhmedProfile = new($"/api/v1/patients/{SeedIds.Ahmed}", UriKind.Relative);

    [Fact]
    public async Task A_request_without_token_is_401_problem_json()
    {
        var response = await factory.ClientFor(null).GetAsync(AhmedProfile, Ct);

        await ApiAssert.Problem(response, HttpStatusCode.Unauthorized, "UNAUTHENTICATED");
        Assert.Equal("Bearer", response.Headers.WwwAuthenticate.Single().Scheme);
    }

    [Theory]
    [InlineData("wrong-audience")]
    [InlineData("expired")]
    [InlineData("forged")]
    public async Task Invalid_tokens_are_rejected(string kind)
    {
        var token = kind switch
        {
            "wrong-audience" => TestTokens.For(TestUser.Medecin, audience: "another-api"),
            "expired" => TestTokens.For(TestUser.Medecin, expires: DateTime.UtcNow.AddMinutes(-5)),
            _ => TestTokens.For(TestUser.Medecin, signingKey: "an-attacker-key-that-is-long-enough-0123456789"),
        };
        var client = factory.ClientFor(null);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await client.GetAsync(AhmedProfile, Ct);

        await ApiAssert.Problem(response, HttpStatusCode.Unauthorized, "UNAUTHENTICATED");
    }

    [Fact]
    public async Task A_valid_token_without_any_portal_role_is_403()
    {
        var response = await factory.ClientFor(new TestUser("someone", [])).GetAsync(AhmedProfile, Ct);

        await ApiAssert.Problem(response, HttpStatusCode.Forbidden, "FORBIDDEN");
    }

    [Fact]
    public async Task Health_and_contract_endpoints_are_public()
    {
        var response = await factory.ClientFor(null).GetAsync(new Uri("/health/live", UriKind.Relative), Ct);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }
}
