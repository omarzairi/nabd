using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using PatientPortal.Domain.Application;
using PatientPortal.Infrastructure.Persistence;

namespace PatientPortal.Infrastructure.Hosting;

/// <summary>Advances the simulated ambulance missions periodically (<see cref="AmbulanceMissionService"/>).</summary>
public sealed class AmbulanceMissionSimulatorService(
    IServiceScopeFactory scopes, AmbulanceMissionOptions options, TimeProvider clock, ILogger<AmbulanceMissionSimulatorService> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.SimulateMissions)
        {
            return;
        }

        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(options.TickSeconds), clock);
        while (await NextTickAsync(timer, stoppingToken))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var changed = await scope.ServiceProvider.GetRequiredService<AmbulanceMissionService>().AdvanceAsync(stoppingToken);
                if (changed > 0)
                {
                    logger.LogInformation("Ambulance missions advanced: {Changed}", changed);
                }
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Ambulance mission tick failed");
            }
        }
    }

    internal static async Task<bool> NextTickAsync(PeriodicTimer timer, CancellationToken stoppingToken)
    {
        try
        {
            return await timer.WaitForNextTickAsync(stoppingToken);
        }
        catch (OperationCanceledException)
        {
            return false;
        }
    }
}

/// <summary>Deletes idempotency records past their 24 h retention, hourly.</summary>
public sealed class IdempotencyJanitorService(IServiceScopeFactory scopes, TimeProvider clock, ILogger<IdempotencyJanitorService> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1), clock);
        while (await AmbulanceMissionSimulatorService.NextTickAsync(timer, stoppingToken))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<PortalDbContext>();
                var now = clock.UtcNow();
                var deleted = await db.IdempotencyRecords.Where(r => r.ExpiresAt <= now).ExecuteDeleteAsync(stoppingToken);
                logger.LogInformation("Expired idempotency records deleted: {Deleted}", deleted);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Idempotency janitor run failed");
            }
        }
    }
}

public static class BackgroundJobsServiceCollectionExtensions
{
    public static IServiceCollection AddPortalBackgroundJobs(this IServiceCollection services)
    {
        services.AddSingleton(sp =>
        {
            var options = new AmbulanceMissionOptions();
            sp.GetRequiredService<IConfiguration>().GetSection("Portal:Ambulance").Bind(options);
            return options;
        });
        services.AddScoped<AmbulanceMissionService>();
        services.AddHostedService<AmbulanceMissionSimulatorService>();
        services.AddHostedService<IdempotencyJanitorService>();
        return services;
    }
}
