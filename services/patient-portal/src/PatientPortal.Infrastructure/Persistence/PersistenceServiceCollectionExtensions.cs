using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using PatientPortal.Domain.Application;

namespace PatientPortal.Infrastructure.Persistence;

/// <summary>Database provider of the portal.</summary>
public enum DatabaseProvider
{
    /// <summary>PostgreSQL 18 (compose, production); schema managed by EF Core migrations.</summary>
    Postgres,

    /// <summary>SQLite (tests and the <c>Testing</c> environment used by contract tests); schema created from the model.</summary>
    Sqlite,
}

/// <summary>Database settings: <c>Database__Provider</c> and <c>ConnectionStrings__Portal</c> (compose).</summary>
public sealed record DatabaseSettings(DatabaseProvider Provider, string ConnectionString)
{
    /// <summary>Local default (compose publishes PostgreSQL on 127.0.0.1:5432); compose sets <c>ConnectionStrings__Portal</c>.</summary>
    public const string DefaultConnectionString = "Host=localhost;Port=5432;Database=portal;Username=portal";

    public static DatabaseSettings From(IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        return new DatabaseSettings(
            configuration.GetValue("Database:Provider", DatabaseProvider.Postgres),
            configuration.GetConnectionString("Portal") ?? DefaultConnectionString);
    }

    /// <summary>Name of the only environment allowed to run on SQLite (in-process tests, contract tests).</summary>
    public const string TestingEnvironment = "Testing";

    public bool IsInMemorySqlite =>
        Provider == DatabaseProvider.Sqlite && ConnectionString.Contains("Mode=Memory", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Startup check: SQLite has no migrations, no row-level locking and serialises writers, so the concurrency
    /// guarantees of the portal hold only on PostgreSQL. A misconfigured deployment fails fast instead of running on it.
    /// </summary>
    public void EnsureAllowedIn(IHostEnvironment environment)
    {
        ArgumentNullException.ThrowIfNull(environment);
        if (Provider == DatabaseProvider.Sqlite && !environment.IsEnvironment(TestingEnvironment))
        {
            throw new InvalidOperationException(
                $"Database:Provider=Sqlite is only allowed in the {TestingEnvironment} environment (current: {environment.EnvironmentName}).");
        }
    }
}

/// <summary>A shared in-memory SQLite database lives as long as one connection is open: this one lives with the app.</summary>
public sealed class SqliteKeepAlive : IDisposable
{
    private readonly SqliteConnection? _connection;

    public SqliteKeepAlive(DatabaseSettings settings)
    {
        ArgumentNullException.ThrowIfNull(settings);
        if (settings.IsInMemorySqlite)
        {
            _connection = new SqliteConnection(settings.ConnectionString);
            _connection.Open();
        }
    }

    public void Dispose() => _connection?.Dispose();
}

public static class PersistenceServiceCollectionExtensions
{
    /// <summary>Registers the EF Core adapters. Configuration is read when the container is built (test overrides apply).</summary>
    public static IServiceCollection AddPortalPersistence(this IServiceCollection services)
    {
        services.TryAddSingleton(TimeProvider.System);
        services.AddSingleton(sp => DatabaseSettings.From(sp.GetRequiredService<IConfiguration>()));
        services.AddSingleton<SqliteKeepAlive>();
        services.AddDbContext<PortalDbContext>((sp, options) =>
        {
            var settings = sp.GetRequiredService<DatabaseSettings>();
            _ = settings.Provider switch
            {
                DatabaseProvider.Sqlite => options.UseSqlite(settings.ConnectionString),
                _ => options.UseNpgsql(settings.ConnectionString, npgsql => npgsql.MigrationsHistoryTable("__ef_migrations_history")),
            };
            options.UseSnakeCaseNamingConvention();
        });
        services.AddScoped<IPortalUnitOfWork, EfPortalUnitOfWork>();
        services.AddScoped<IPortalQueries, EfPortalQueries>();
        services.AddScoped<Idempotency.IIdempotencyStore, Idempotency.EfIdempotencyStore>();
        services.AddSingleton<IIdGenerator, UuidV7Generator>();
        return services;
    }
}
