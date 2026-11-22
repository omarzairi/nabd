using System.Net;
using System.Text.Json;
using PatientPortal.Api.Contract;

namespace PatientPortal.Tests.Support;

/// <summary>Assertions on HTTP responses, including conformance of bodies to the contract's schemas.</summary>
public static class ApiAssert
{
    private static readonly Lazy<ContractSchemas> Contract = new(() => ContractSchemas.Load(TestPaths.OpenApiContract));

    public static async Task<JsonElement> JsonBody(HttpResponseMessage response, HttpStatusCode expected, string schema)
    {
        var text = await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.True(response.StatusCode == expected, $"Expected {(int)expected}, got {(int)response.StatusCode}: {text}");
        var body = JsonDocument.Parse(text).RootElement.Clone();
        MatchesSchema(body, schema);
        return body;
    }

    /// <summary>A problem+json body (contract <c>Problem</c>) with the given status and code.</summary>
    public static async Task<JsonElement> Problem(HttpResponseMessage response, HttpStatusCode expected, string code)
    {
        var text = await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.True(response.StatusCode == expected, $"Expected {(int)expected}, got {(int)response.StatusCode}: {text}");
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        var body = JsonDocument.Parse(text).RootElement.Clone();
        MatchesSchema(body, "Problem");
        Assert.Equal(code, body.GetProperty("code").GetString());
        Assert.Equal((int)expected, body.GetProperty("status").GetInt32());
        return body;
    }

    public static void MatchesSchema(JsonElement body, string schema)
    {
        var errors = Contract.Value.Validate(schema, body);
        Assert.True(errors.Count == 0, $"Body does not match contract schema {schema}: {string.Join("; ", errors.Select(e => $"{e.Field}: {e.Message}"))}\n{body}");
    }
}
