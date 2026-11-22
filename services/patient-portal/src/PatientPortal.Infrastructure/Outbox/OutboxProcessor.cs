using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using PatientPortal.Domain.Application;
using PatientPortal.Infrastructure.Persistence;

namespace PatientPortal.Infrastructure.Outbox;

/// <summary>Driven port: publishes one outbox message as a CloudEvent (binary mode) and waits for the broker's ack.</summary>
public interface IEventPublisher
{
    Task PublishAsync(OutboxMessage message, CancellationToken cancellationToken);
}

/// <summary>Settings of the outbox relay (<c>Portal__Outbox__*</c>).</summary>
public sealed class OutboxOptions
{
    public bool Enabled { get; set; } = true;

    public int BatchSize { get; set; } = 50;

    public int PollIntervalMilliseconds { get; set; } = 500;

    /// <summary>Upper bound of the exponential back-off between two attempts of a failing message.</summary>
    public int MaxBackoffSeconds { get; set; } = 60;
}

/// <summary>
/// <i>Transactional Outbox</i> relay [MS-OUTBOX]: reads pending rows in creation order and publishes them one by one.
/// Delivery is at least once (consumers deduplicate on <c>ce_id</c>); a failure stops the batch so that the events
/// of a patient are never reordered, and the failing row is retried with exponential back-off.
/// </summary>
public sealed class OutboxProcessor(PortalDbContext db, IEventPublisher publisher, TimeProvider clock, OutboxOptions options, ILogger<OutboxProcessor> logger)
{
    /// <summary>Publishes up to one batch; returns how many messages were published.</summary>
    public async Task<int> ProcessBatchAsync(CancellationToken cancellationToken)
    {
        var now = clock.UtcNow();
        var pending = await db.OutboxMessages
            .Where(m => m.PublishedAt == null)
            .OrderBy(m => m.CreatedAt)
            .ThenBy(m => m.Id)
            .Take(options.BatchSize)
            .ToListAsync(cancellationToken);

        var published = 0;
        foreach (var message in pending)
        {
            if (message.NextAttemptAt > now)
            {
                break; // the head of the queue is backing off: later events must not overtake it
            }

            try
            {
                await publisher.PublishAsync(message, cancellationToken);
                message.PublishedAt = clock.UtcNow();
                message.LastError = null;
                message.NextAttemptAt = null;
                published++;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                message.Attempts++;
                message.LastError = Truncate($"{ex.GetType().Name}: {ex.Message}", 1000);
                message.NextAttemptAt = now + Backoff(message.Attempts);
                logger.LogWarning(
                    ex, "Outbox message {EventId} ({Type}) not published, attempt {Attempts}; retry at {NextAttempt}",
                    message.Id, message.Type, message.Attempts, message.NextAttemptAt);
                await db.SaveChangesAsync(cancellationToken);
                break;
            }

            await db.SaveChangesAsync(cancellationToken);
        }

        return published;
    }

    /// <summary>1 s, 2 s, 4 s… capped at <see cref="OutboxOptions.MaxBackoffSeconds"/>.</summary>
    internal TimeSpan Backoff(int attempts) =>
        TimeSpan.FromSeconds(Math.Min(options.MaxBackoffSeconds, Math.Pow(2, Math.Min(attempts - 1, 16))));

    private static string Truncate(string value, int length) => value.Length <= length ? value : value[..length];
}
