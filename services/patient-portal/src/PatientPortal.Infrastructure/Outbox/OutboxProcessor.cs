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

    /// <summary>Failed attempts after which a message is parked (poison message) instead of retried.</summary>
    public int MaxAttempts { get; set; } = 10;

    /// <summary>How long published rows are kept (audit, manual replay) before the janitor deletes them.</summary>
    public int PublishedRetentionHours { get; set; } = 168;
}

/// <summary>
/// <i>Transactional Outbox</i> relay [MS-OUTBOX]: reads pending rows in creation order and publishes them one by one.
/// Delivery is at least once (consumers deduplicate on <c>ce_id</c>). Ordering is guaranteed per Kafka key (patientId)
/// — <i>per-key head-of-line blocking</i>: a failing row holds back the later rows of its own key only, other patients'
/// events keep flowing. A row is retried with exponential back-off and, after <see cref="OutboxOptions.MaxAttempts"/>
/// failures, parked (<i>poison message</i>) for an operator.
/// </summary>
public sealed class OutboxProcessor(PortalDbContext db, IEventPublisher publisher, TimeProvider clock, OutboxOptions options, ILogger<OutboxProcessor> logger)
{
    /// <summary>Publishes up to one batch; returns how many messages were published.</summary>
    public async Task<int> ProcessBatchAsync(CancellationToken cancellationToken)
    {
        var now = clock.UtcNow();

        // Keys whose head row is parked or backing off are filtered out in SQL, so a blocked patient with many pending
        // rows can never fill the batch and starve the others.
        var pending = await db.OutboxMessages
            .Where(m => m.PublishedAt == null && m.ParkedAt == null)
            .Where(m => !db.OutboxMessages.Any(head =>
                head.MessageKey == m.MessageKey && head.PublishedAt == null && (head.ParkedAt != null || head.NextAttemptAt > now)))
            .OrderBy(m => m.CreatedAt)
            .ThenBy(m => m.Id)
            .Take(options.BatchSize)
            .ToListAsync(cancellationToken);

        var blockedKeys = new HashSet<string>(StringComparer.Ordinal);
        var published = 0;
        foreach (var message in pending)
        {
            if (blockedKeys.Contains(message.MessageKey))
            {
                continue; // an earlier event of this patient failed in this batch: it must not be overtaken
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
                blockedKeys.Add(message.MessageKey);
                RecordFailure(message, ex, now);
            }

            await db.SaveChangesAsync(cancellationToken);
        }

        return published;
    }

    /// <summary>Deletes the rows published longer ago than <see cref="OutboxOptions.PublishedRetentionHours"/>; pending and parked rows stay.</summary>
    public Task<int> PurgePublishedAsync(CancellationToken cancellationToken)
    {
        var cutoff = clock.UtcNow() - TimeSpan.FromHours(options.PublishedRetentionHours);
        return db.OutboxMessages
            .Where(m => m.PublishedAt != null && m.PublishedAt <= cutoff)
            .ExecuteDeleteAsync(cancellationToken);
    }

    private void RecordFailure(OutboxMessage message, Exception ex, DateTime now)
    {
        message.Attempts++;
        message.LastError = Truncate($"{ex.GetType().Name}: {ex.Message}", 1000);
        if (message.Attempts >= options.MaxAttempts)
        {
            message.ParkedAt = clock.UtcNow();
            message.NextAttemptAt = null;
            logger.LogError(
                ex, "Outbox message {EventId} ({Type}) parked after {Attempts} failed attempts; key {MessageKey} is held until an operator replays or discards it",
                message.Id, message.Type, message.Attempts, message.MessageKey);
            return;
        }

        message.NextAttemptAt = now + Backoff(message.Attempts);
        logger.LogWarning(
            ex, "Outbox message {EventId} ({Type}) not published, attempt {Attempts}; retry at {NextAttempt}",
            message.Id, message.Type, message.Attempts, message.NextAttemptAt);
    }

    /// <summary>1 s, 2 s, 4 s… capped at <see cref="OutboxOptions.MaxBackoffSeconds"/>.</summary>
    internal TimeSpan Backoff(int attempts) =>
        TimeSpan.FromSeconds(Math.Min(options.MaxBackoffSeconds, Math.Pow(2, Math.Min(attempts - 1, 16))));

    private static string Truncate(string value, int length) => value.Length <= length ? value : value[..length];
}
