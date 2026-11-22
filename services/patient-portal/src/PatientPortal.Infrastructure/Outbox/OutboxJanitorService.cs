using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using PatientPortal.Infrastructure.Hosting;

namespace PatientPortal.Infrastructure.Outbox;

/// <summary>
/// Hourly purge of the outbox rows published longer ago than <see cref="OutboxOptions.PublishedRetentionHours"/>, so the
/// table does not grow without bound. Off together with the relay (<c>Portal:Outbox:Enabled=false</c>, as in tests).
/// </summary>
public sealed class OutboxJanitorService(
    IServiceScopeFactory scopes, OutboxOptions options, TimeProvider clock, ILogger<OutboxJanitorService> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.Enabled)
        {
            return;
        }

        using var timer = new PeriodicTimer(TimeSpan.FromHours(1), clock);
        while (await AmbulanceMissionSimulatorService.NextTickAsync(timer, stoppingToken))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var deleted = await scope.ServiceProvider.GetRequiredService<OutboxProcessor>().PurgePublishedAsync(stoppingToken);
                logger.LogInformation("Published outbox messages purged: {Deleted}", deleted);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Outbox janitor run failed");
            }
        }
    }
}
