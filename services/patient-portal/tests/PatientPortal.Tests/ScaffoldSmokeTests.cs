using System.Net;
using Microsoft.AspNetCore.Mvc.Testing;

namespace PatientPortal.Tests;

public sealed class ScaffoldSmokeTests
{
    [Fact]
    public async Task Liveness_probe_answers_200()
    {
        await using var factory = new WebApplicationFactory<Program>();
        using var client = factory.CreateClient();

        var response = await client.GetAsync(new Uri("/health/live", UriKind.Relative), TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }
}
