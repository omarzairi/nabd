using Microsoft.AspNetCore.Authorization;
using PatientPortal.Api.Contract;
using PatientPortal.Api.Endpoints;
using PatientPortal.Api.Http;
using PatientPortal.Api.Observability;
using PatientPortal.Api.Security;
using PatientPortal.Domain.Application;
using PatientPortal.Infrastructure.Hosting;
using PatientPortal.Infrastructure.Messaging;
using PatientPortal.Infrastructure.Persistence;
using PatientPortal.Infrastructure.Seed;
using PatientPortal.Infrastructure.Serialization;

namespace PatientPortal.Api;

/// <summary>
/// Composition root of the portal: wires the hexagon (core use cases, driven adapters, HTTP driving adapter).
/// Configuration is always read from the built container, so environment variables and test overrides both apply.
/// </summary>
public static class PortalApi
{
    public const string BasePath = "/api/v1";
    public const string ServiceName = "patient-portal";

    public static WebApplicationBuilder AddPortal(this WebApplicationBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        var services = builder.Services;

        // Port 8083 (design spec §4) unless ASPNETCORE_URLS / ASPNETCORE_HTTP_PORTS say otherwise (the image sets the latter).
        if (string.IsNullOrEmpty(builder.Configuration[WebHostDefaults.ServerUrlsKey]) && string.IsNullOrEmpty(builder.Configuration["HTTP_PORTS"]))
        {
            builder.WebHost.UseUrls("http://+:8083");
        }

        builder.WebHost.ConfigureKestrel(kestrel => kestrel.Limits.MaxRequestBodySize = 1024 * 1024);
        services.Configure<HostOptions>(host => host.ShutdownTimeout = TimeSpan.FromSeconds(20));
        builder.AddPortalObservability();
        services.AddPortalHealthChecks();
        services.ConfigureHttpJsonOptions(json => PortalJson.Configure(json.SerializerOptions));
        services.AddProblemDetails();
        services.AddExceptionHandler<PortalExceptionHandler>();

        // Contract and seed data come from contracts/ (copied next to the binaries; overridable).
        services.AddSingleton(sp => ContractSchemas.Load(
            sp.GetRequiredService<IConfiguration>()["Portal:ContractPath"] ?? Path.Combine(AppContext.BaseDirectory, "contracts", "patient-portal.v1.yaml")));
        services.AddSingleton(sp =>
        {
            var path = sp.GetRequiredService<IConfiguration>()["SEED_DATA_PATH"] ?? Path.Combine(AppContext.BaseDirectory, "seed", "seed-data.yaml");
            return new SeedReference(File.Exists(path) ? SeedImporter.Read(path) : null, path);
        });

        // Core use cases and driven adapters.
        services.AddPortalPersistence();
        services.AddPortalMessaging();
        services.AddPortalBackgroundJobs();
        services.AddPortalRollingAvailability();
        services.AddSingleton(sp =>
        {
            var options = new EmergencyOptions();
            options.DefaultDestination = sp.GetRequiredService<SeedReference>().Document?.DefaultDestination ?? options.DefaultDestination;
            sp.GetRequiredService<IConfiguration>().GetSection("Portal:Emergency").Bind(options);
            return options;
        });
        services.AddScoped<PortalReadService>();
        services.AddScoped<PatientProfileService>();
        services.AddScoped<AppointmentService>();
        services.AddScoped<EmergencyCareService>();

        // Security.
        services.AddPortalAuthentication();
        services.AddAuthorization();
        services.AddOptions<EmergencyAccessOptions>().BindConfiguration("Portal:Emergency");
        services.AddSingleton<IAuthorizationHandler, EmergencyClientHandler>();
        return builder;
    }

    /// <summary>Startup checks, schema creation / migration and seed import, before the first request is served.</summary>
    public static async Task InitializeAsync(this WebApplication app, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(app);
        app.Services.GetRequiredService<AuthSettings>().EnsureAllowedIn(app.Environment);
        app.Services.GetRequiredService<DatabaseSettings>().EnsureAllowedIn(app.Environment);
        _ = app.Services.GetRequiredService<ContractSchemas>();
        var seed = app.Services.GetRequiredService<SeedReference>();
        if (seed.Document is null)
        {
            app.Logger.LogWarning("Seed data file {SeedPath} not found: starting without reference data", seed.Path);
        }

        await PortalDatabaseInitializer.InitializeAsync(app.Services, seed.Document, app.Logger, cancellationToken);
    }

    public static WebApplication UsePortal(this WebApplication app)
    {
        ArgumentNullException.ThrowIfNull(app);
        app.UseCorrelationId();
        app.UseExceptionHandler();
        app.UseStatusCodePages(context => WriteStatusProblemAsync(context.HttpContext));
        app.UseAuthentication();
        app.UseAuthorization();

        app.MapPortalHealth();
        app.MapDocumentation();
        var api = app.MapGroup(BasePath);
        api.MapReadEndpoints();
        api.MapAppointmentEndpoints();
        api.MapPatientEndpoints();
        api.MapEmergencyEndpoints();
        return app;
    }

    private static Task WriteStatusProblemAsync(HttpContext http) => http.Response.StatusCode switch
    {
        StatusCodes.Status404NotFound => Problems.WriteAsync(http, 404, ProblemCodes.NotFound, "Aucune ressource ne correspond à cette URL."),
        StatusCodes.Status405MethodNotAllowed => Problems.WriteAsync(http, 405, ProblemCodes.MethodNotAllowed, "Cette méthode n'est pas permise sur cette ressource."),
        StatusCodes.Status415UnsupportedMediaType => Problems.WriteAsync(http, 415, ProblemCodes.UnsupportedMediaType, "Type de contenu non pris en charge."),
        var status => Problems.WriteAsync(http, status, ProblemCodes.ValidationError, "La requête ne peut pas être traitée."),
    };
}

/// <summary>The seed document read at startup (<c>SEED_DATA_PATH</c>), if present.</summary>
public sealed record SeedReference(SeedDocument? Document, string Path);
