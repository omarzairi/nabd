using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Time.Testing;
using PatientPortal.Domain.Application;
using PatientPortal.Infrastructure.Persistence;
using PatientPortal.Infrastructure.Seed;

namespace PatientPortal.Tests.Support;

/// <summary>
/// Shared-cache in-memory SQLite database: real relational semantics (transactions, unique and partial indexes,
/// concurrency tokens) without any container. A keep-alive connection holds the database for the test's lifetime.
/// </summary>
public sealed class SqliteTestDatabase : IAsyncDisposable
{
    /// <summary>Day J of the tests: the seed's relative slots are materialised from this instant.</summary>
    public static readonly DateTimeOffset ReferenceNow = new(2026, 11, 17, 10, 0, 0, TimeSpan.Zero);

    private readonly SqliteConnection _keepAlive;

    private SqliteTestDatabase(SqliteConnection keepAlive, string connectionString, FakeTimeProvider clock)
    {
        _keepAlive = keepAlive;
        ConnectionString = connectionString;
        Clock = clock;
    }

    public string ConnectionString { get; }

    public FakeTimeProvider Clock { get; }

    public static string NewConnectionString() => $"Data Source=portal-test-{Guid.NewGuid():N};Mode=Memory;Cache=Shared";

    public static async Task<SqliteTestDatabase> CreateAsync(bool seed = true)
    {
        var connectionString = NewConnectionString();
        var keepAlive = new SqliteConnection(connectionString);
        await keepAlive.OpenAsync();
        var database = new SqliteTestDatabase(keepAlive, connectionString, new FakeTimeProvider(ReferenceNow));
        await using var db = database.CreateContext();
        await db.Database.EnsureCreatedAsync();
        if (seed)
        {
            await SeedImporter.ImportAsync(db, SeedImporter.Read(TestPaths.SeedData), database.Clock.UtcNow(), CancellationToken.None);
        }

        return database;
    }

    public PortalDbContext CreateContext() => new(
        new DbContextOptionsBuilder<PortalDbContext>().UseSqlite(ConnectionString).UseSnakeCaseNamingConvention().Options,
        Clock);

    public async ValueTask DisposeAsync() => await _keepAlive.DisposeAsync();
}
