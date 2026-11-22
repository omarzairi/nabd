using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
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

public static class PersistenceServiceCollectionExtensions
{
    /// <summary>Local default (compose publishes PostgreSQL on 127.0.0.1:5432); compose sets <c>ConnectionStrings__Portal</c>.</summary>
    public const string DefaultConnectionString = "Host=localhost;Port=5432;Database=portal;Username=portal";

    public static IServiceCollection AddPortalPersistence(this IServiceCollection services, IConfiguration configuration)
    {
        var provider = configuration.GetValue("Database:Provider", DatabaseProvider.Postgres);
        var connectionString = configuration.GetConnectionString("Portal") ?? DefaultConnectionString;

        services.AddDbContext<PortalDbContext>(options =>
        {
            _ = provider switch
            {
                DatabaseProvider.Sqlite => options.UseSqlite(connectionString),
                _ => options.UseNpgsql(connectionString, npgsql => npgsql.MigrationsHistoryTable("__ef_migrations_history")),
            };
            options.UseSnakeCaseNamingConvention();
        });
        services.TryAddSingleton(TimeProvider.System);
        services.AddScoped<IPortalUnitOfWork, EfPortalUnitOfWork>();
        services.AddScoped<IPortalQueries, EfPortalQueries>();
        services.AddSingleton<IIdGenerator, UuidV7Generator>();
        return services;
    }
}
