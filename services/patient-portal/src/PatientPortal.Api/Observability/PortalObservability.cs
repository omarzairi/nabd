using System.Diagnostics;
using System.Text.RegularExpressions;
using Npgsql;
using OpenTelemetry;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;
using PatientPortal.Infrastructure.Messaging;

namespace PatientPortal.Api.Observability;

/// <summary>
/// Logs, traces and metrics (design spec §11). OpenTelemetry is configured by the standard <c>OTEL_*</c> variables
/// (compose: OTLP gRPC to otel-lgtm:4317); an absent collector only drops telemetry, it never fails a request.
/// </summary>
public static partial class PortalObservability
{
    public const string CorrelationHeader = "X-Correlation-Id";
    private const string RequestIdHeader = "X-Request-Id";

    public static WebApplicationBuilder AddPortalObservability(this WebApplicationBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        var serviceName = builder.Configuration["OTEL_SERVICE_NAME"] ?? PortalApi.ServiceName;
        NabdJsonConsoleFormatter.ServiceName = serviceName;

        builder.Logging.ClearProviders();
        builder.Logging.AddConsole(options => options.FormatterName = NabdJsonConsoleFormatter.FormatterName);
        builder.Logging.AddConsoleFormatter<NabdJsonConsoleFormatter, Microsoft.Extensions.Logging.Console.ConsoleFormatterOptions>(
            options => options.IncludeScopes = true);

        var disabled = string.Equals(builder.Configuration["OTEL_SDK_DISABLED"], "true", StringComparison.OrdinalIgnoreCase)
            || builder.Environment.IsEnvironment(Security.AuthSettings.TestingEnvironment);
        if (!disabled)
        {
            builder.Services.AddOpenTelemetry()
                .ConfigureResource(resource => resource.AddService(serviceName))
                .WithTracing(tracing => tracing
                    .AddAspNetCoreInstrumentation(options => options.Filter = http => !http.Request.Path.StartsWithSegments("/health"))
                    .AddHttpClientInstrumentation()
                    .AddNpgsql()
                    .AddSource(KafkaEventPublisher.ActivitySourceName))
                .WithMetrics(metrics => metrics
                    .AddAspNetCoreInstrumentation()
                    .AddHttpClientInstrumentation()
                    .AddRuntimeInstrumentation())
                .WithLogging()
                .UseOtlpExporter();
        }

        return builder;
    }

    /// <summary>
    /// Correlation id of the request (header <c>X-Correlation-Id</c>, else the gateway's <c>X-Request-Id</c>, else
    /// the trace id): echoed back and attached to every log line of the request.
    /// </summary>
    public static WebApplication UseCorrelationId(this WebApplication app)
    {
        ArgumentNullException.ThrowIfNull(app);
        var logger = app.Services.GetRequiredService<ILoggerFactory>().CreateLogger("PatientPortal.Http");
        app.Use(async (http, next) =>
        {
            var correlationId = Sanitize(http.Request.Headers[CorrelationHeader].FirstOrDefault())
                ?? Sanitize(http.Request.Headers[RequestIdHeader].FirstOrDefault())
                ?? Activity.Current?.TraceId.ToHexString()
                ?? http.TraceIdentifier;
            http.Response.Headers[CorrelationHeader] = correlationId;
            using (logger.BeginScope(new Dictionary<string, object?> { [NabdJsonConsoleFormatter.CorrelationScopeKey] = correlationId }))
            {
                await next(http);
            }
        });
        return app;
    }

    /// <summary>Only short, plain identifiers are trusted from clients (no log injection).</summary>
    private static string? Sanitize(string? value) => value is not null && SafeId().IsMatch(value) ? value : null;

    [GeneratedRegex("^[A-Za-z0-9._:-]{1,128}$", RegexOptions.CultureInvariant)]
    private static partial Regex SafeId();
}
