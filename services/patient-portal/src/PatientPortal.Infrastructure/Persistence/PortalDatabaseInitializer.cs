using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using PatientPortal.Domain.Application;
using PatientPortal.Infrastructure.Seed;

namespace PatientPortal.Infrastructure.Persistence;

/// <summary>
/// Startup step: creates or migrates the schema, then imports the seed data (idempotent). Retries while the database
/// is not reachable yet (bounded), so a slow PostgreSQL start does not crash the container.
/// </summary>
public static class PortalDatabaseInitializer
{
    public static async Task InitializeAsync(
        IServiceProvider services, SeedDocument? seed, ILogger logger, CancellationToken cancellationToken, int maxAttempts = 10)
    {
        ArgumentNullException.ThrowIfNull(services);
        ArgumentNullException.ThrowIfNull(logger);
        _ = services.GetRequiredService<SqliteKeepAlive>(); // opens the in-memory database before anything else
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                await using var scope = services.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<PortalDbContext>();
                if (db.Database.IsSqlite())
                {
                    await db.Database.EnsureCreatedAsync(cancellationToken);
                }
                else
                {
                    await db.Database.MigrateAsync(cancellationToken);
                }

                if (seed is not null)
                {
                    var clock = scope.ServiceProvider.GetRequiredService<TimeProvider>();
                    var inserted = await SeedImporter.ImportAsync(db, seed, clock.UtcNow(), cancellationToken);
                    logger.LogInformation("Seed data imported: {Inserted} new rows", inserted);
                }

                return;
            }
            catch (Exception ex) when (attempt < maxAttempts && ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Database not ready (attempt {Attempt}/{MaxAttempts}), retrying", attempt, maxAttempts);
                await Task.Delay(TimeSpan.FromSeconds(Math.Min(2 * attempt, 10)), cancellationToken);
            }
        }
    }
}
