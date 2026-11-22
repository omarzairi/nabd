using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace PatientPortal.Infrastructure.Outbox;

/// <summary>Background loop running the outbox relay; stops cleanly with the host (graceful shutdown).</summary>
public sealed class OutboxRelayService(IServiceScopeFactory scopes, OutboxOptions options, ILogger<OutboxRelayService> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.Enabled)
        {
            logger.LogInformation("Outbox relay disabled (Portal:Outbox:Enabled=false)");
            return;
        }

        while (!stoppingToken.IsCancellationRequested)
        {
            var published = 0;
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                published = await scope.ServiceProvider.GetRequiredService<OutboxProcessor>().ProcessBatchAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                // Database unreachable, etc.: keep the loop alive, the rows stay in the outbox.
                logger.LogWarning(ex, "Outbox relay iteration failed");
            }

            if (published < options.BatchSize)
            {
                try
                {
                    await Task.Delay(options.PollIntervalMilliseconds, stoppingToken);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }
        }
    }
}
