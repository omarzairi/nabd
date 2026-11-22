using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace PatientPortal.Infrastructure.Persistence;

/// <summary>Used only by <c>dotnet ef migrations add</c> (PostgreSQL model; no connection is opened).</summary>
internal sealed class PortalDbContextDesignTimeFactory : IDesignTimeDbContextFactory<PortalDbContext>
{
    public PortalDbContext CreateDbContext(string[] args)
    {
        var options = new DbContextOptionsBuilder<PortalDbContext>()
            .UseNpgsql(PersistenceServiceCollectionExtensions.DefaultConnectionString, npgsql => npgsql.MigrationsHistoryTable("__ef_migrations_history"))
            .UseSnakeCaseNamingConvention()
            .Options;
        return new PortalDbContext(options, TimeProvider.System);
    }
}
