using System.Diagnostics;
using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using OpenTelemetry.Trace;
using PatientPortal.Api.Observability;
using PatientPortal.Tests.Support;

namespace PatientPortal.Tests.Api;

public sealed class OperabilityTests(PortalApiFactory factory) : IClassFixture<PortalApiFactory>
{
    [Fact]
    public async Task Liveness_and_readiness_probes_answer_without_a_token()
    {
        var client = factory.ClientFor(null);

        var live = await client.GetPathAsync("/health/live");
        var ready = await client.GetPathAsync("/health/ready");

        Assert.Equal(HttpStatusCode.OK, live.StatusCode);
        Assert.Equal(HttpStatusCode.OK, ready.StatusCode);
        var body = JsonDocument.Parse(await ready.BodyAsync()).RootElement;
        Assert.Equal("UP", body.GetProperty("status").GetString());
        Assert.Equal("UP", body.GetProperty("checks").GetProperty("database").GetString());
    }

    [Fact]
    public async Task The_scalar_reference_ui_is_served()
    {
        var redirect = await factory.ClientFor(null).GetPathAsync("/docs");
        var response = await factory.ClientFor(null).GetPathAsync(redirect.Headers.Location?.OriginalString ?? "/docs/");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Contains("text/html", response.Content.Headers.ContentType?.MediaType, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_correlation_id_is_echoed_and_untrusted_values_are_replaced()
    {
        var client = factory.ClientFor(null);
        using var trusted = new HttpRequestMessage(HttpMethod.Get, new Uri("/health/live", UriKind.Relative));
        trusted.Headers.Add("X-Request-Id", "req-42");
        using var injected = new HttpRequestMessage(HttpMethod.Get, new Uri("/health/live", UriKind.Relative));
        injected.Headers.TryAddWithoutValidation("X-Correlation-Id", "x\"}{\"level\":\"FATAL");

        var first = await client.SendAsync(trusted, TestContext.Current.CancellationToken);
        var second = await client.SendAsync(injected, TestContext.Current.CancellationToken);

        Assert.Equal("req-42", first.Headers.GetValues("X-Correlation-Id").Single());
        Assert.DoesNotContain("\"", second.Headers.GetValues("X-Correlation-Id").Single(), StringComparison.Ordinal);
    }

    [Fact]
    public void Telemetry_export_is_off_in_the_testing_environment()
    {
        _ = factory.CreateClient();

        Assert.Null(factory.Services.GetService<TracerProvider>());
    }

    [Fact]
    public void Log_lines_are_json_with_the_platform_fields()
    {
        using var activity = new Activity("test").SetIdFormat(ActivityIdFormat.W3C).Start();
        var formatter = new NabdJsonConsoleFormatter();
        var scopes = new LoggerExternalScopeProvider();
        using var writer = new StringWriter();

        using (scopes.Push(new Dictionary<string, object?> { ["correlation_id"] = "0190a000-0000-7000-8005-000000000001" }))
        {
            formatter.Write(
                new Microsoft.Extensions.Logging.Abstractions.LogEntry<string>(LogLevel.Warning, "PatientPortal.Test", new EventId(1), "Créneau refusé", null, (s, _) => s),
                scopes,
                writer);
        }

        var line = JsonDocument.Parse(writer.ToString()).RootElement;
        Assert.Equal(
            ["timestamp", "level", "service", "trace_id", "span_id", "correlation_id", "message", "category"],
            line.EnumerateObject().Select(p => p.Name));
        Assert.Equal("WARN", line.GetProperty("level").GetString());
        Assert.Equal("patient-portal", line.GetProperty("service").GetString());
        Assert.Equal(activity.TraceId.ToHexString(), line.GetProperty("trace_id").GetString());
        Assert.Equal("0190a000-0000-7000-8005-000000000001", line.GetProperty("correlation_id").GetString());
        Assert.Equal("Créneau refusé", line.GetProperty("message").GetString());
    }
}
