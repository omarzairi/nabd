using System.Net.Http.Headers;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Time.Testing;
using PatientPortal.Infrastructure.Persistence;

namespace PatientPortal.Tests.Support;

/// <summary>
/// The real API in-process: environment <c>Testing</c>, SQLite shared in-memory database seeded from
/// contracts/seed/seed-data.yaml, Testing-only JWT key, fake clock at day J 10:00 UTC, outbox publisher off.
/// One factory = one isolated database.
/// </summary>
public sealed class PortalApiFactory : WebApplicationFactory<Program>
{
    private readonly string _connectionString = SqliteTestDatabase.NewConnectionString();
    private readonly SqliteConnection _keepAlive;

    public PortalApiFactory()
    {
        _keepAlive = new SqliteConnection(_connectionString);
        _keepAlive.Open();
    }

    public FakeTimeProvider Clock { get; } = new(SqliteTestDatabase.ReferenceNow);

    public HttpClient ClientFor(TestUser? user)
    {
        var client = CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        if (user is not null)
        {
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", TestTokens.For(user));
        }

        return client;
    }

    /// <summary>Direct access to the database for assertions (one row, outbox content…).</summary>
    public PortalDbContext CreateDbContext() => new(
        new DbContextOptionsBuilder<PortalDbContext>()
            .UseSqlite(_connectionString)
            .UseSnakeCaseNamingConvention()
            .Options,
        Clock);

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        builder.UseSetting("Database:Provider", "Sqlite");
        builder.UseSetting("ConnectionStrings:Portal", _connectionString);
        builder.UseSetting("Auth:TestSigningKey", TestTokens.SigningKey);
        builder.UseSetting("KEYCLOAK_ISSUER", TestTokens.Issuer);
        builder.UseSetting("KEYCLOAK_AUDIENCE", TestTokens.Audience);
        builder.UseSetting("SEED_DATA_PATH", TestPaths.SeedData);
        builder.UseSetting("Portal:ContractPath", TestPaths.OpenApiContract);
        builder.UseSetting("Portal:Outbox:Enabled", "false");
        builder.UseSetting("Portal:Ambulance:SimulateMissions", "false");
        builder.UseSetting("Portal:Availability:Enabled", "false");
        builder.UseSetting("OTEL_SDK_DISABLED", "true");
        builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<TimeProvider>();
            services.AddSingleton<TimeProvider>(Clock);
        });
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        if (disposing)
        {
            _keepAlive.Dispose();
        }
    }
}
