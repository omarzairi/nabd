using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using PatientPortal.Domain.Application;
using PatientPortal.Infrastructure.Outbox;
using PatientPortal.Infrastructure.Persistence;
using PatientPortal.Tests.Support;

namespace PatientPortal.Tests.Infrastructure;

/// <summary>Outbox relay with an in-memory publisher (the Kafka adapter is covered by an integration test).</summary>
public sealed class OutboxProcessorTests
{
    private static readonly Actor Medecin = new("sub-belhadj", new HashSet<string> { Actor.MedecinRole }, null, null, "dr.belhadj");

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private sealed class RecordingPublisher : IEventPublisher
    {
        public List<OutboxMessage> Published { get; } = [];

        /// <summary>Messages (by correlation id) refused this many more times by the "broker".</summary>
        public Dictionary<string, int> FailuresLeft { get; } = new(StringComparer.Ordinal);

        public IEnumerable<string> PublishedLabels => Published.Select(m => m.CorrelationId);

        public Task PublishAsync(OutboxMessage message, CancellationToken cancellationToken)
        {
            if (FailuresLeft.TryGetValue(message.CorrelationId, out var left) && left > 0)
            {
                FailuresLeft[message.CorrelationId] = left - 1;
                throw new InvalidOperationException("Broker unavailable");
            }

            Published.Add(message);
            return Task.CompletedTask;
        }
    }

    /// <summary>Adds outbox rows directly; the label is stored as correlation id to identify them.</summary>
    private static async Task AddMessagesAsync(SqliteTestDatabase database, params (Guid Patient, string Label)[] messages)
    {
        await using var db = database.CreateContext();
        var createdAt = database.Clock.GetUtcNow().UtcDateTime;
        foreach (var (patient, label) in messages)
        {
            createdAt = createdAt.AddSeconds(1);
            db.OutboxMessages.Add(new OutboxMessage
            {
                Id = Guid.CreateVersion7(),
                Topic = OutboxMessageFactory.AppointmentsTopic,
                MessageKey = patient.ToString(),
                Type = OutboxMessageFactory.AppointmentBookedType,
                Source = OutboxMessageFactory.Source,
                Subject = patient.ToString(),
                OccurredAt = createdAt,
                ContentType = "application/json",
                Payload = "{}",
                TraceParent = "00-7b2e4c1d9a8f4e6b8c3d2a1f0e9d8c7b-53995c3f42cd8ad8-01",
                CorrelationId = label,
                CreatedAt = createdAt,
            });
        }

        await db.SaveChangesAsync(Ct);
    }

    private static async Task<OutboxMessage> RowAsync(SqliteTestDatabase database, string label)
    {
        await using var db = database.CreateContext();
        return await db.OutboxMessages.SingleAsync(m => m.CorrelationId == label, Ct);
    }

    private static async Task BookTwoAppointmentsAsync(SqliteTestDatabase database)
    {
        await using var db = database.CreateContext();
        var service = new AppointmentService(new EfPortalUnitOfWork(db), new UuidV7Generator(database.Clock), database.Clock);
        await service.BookAsync(Medecin, SeedIds.Ahmed, SeedIds.FreeSlotBelhadjInPerson, "Premier", null, Ct);
        database.Clock.Advance(TimeSpan.FromSeconds(1));
        await service.BookAsync(Medecin, SeedIds.Fatma, SeedIds.FreeSlotDridi, "Second", null, Ct);
    }

    private static OutboxProcessor Processor(
        SqliteTestDatabase database, PortalDbContext db, IEventPublisher publisher, int batchSize = 10, int maxAttempts = 10) =>
        new(db, publisher, database.Clock, new OutboxOptions { BatchSize = batchSize, MaxAttempts = maxAttempts }, NullLogger<OutboxProcessor>.Instance);

    [Fact]
    public async Task Pending_messages_are_published_in_creation_order_and_marked()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await BookTwoAppointmentsAsync(database);
        var publisher = new RecordingPublisher();
        await using var db = database.CreateContext();

        var published = await Processor(database, db, publisher).ProcessBatchAsync(Ct);
        var again = await Processor(database, db, publisher).ProcessBatchAsync(Ct);

        Assert.Equal(2, published);
        Assert.Equal(0, again);
        Assert.Equal([SeedIds.Ahmed.ToString(), SeedIds.Fatma.ToString()], publisher.Published.Select(m => m.MessageKey));
        await using var verify = database.CreateContext();
        Assert.All(await verify.OutboxMessages.ToListAsync(Ct), m => Assert.NotNull(m.PublishedAt));
    }

    [Fact]
    public async Task A_failing_message_blocks_only_its_own_key_until_its_backoff_elapses()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await AddMessagesAsync(database, (SeedIds.Ahmed, "ahmed-1"), (SeedIds.Fatma, "fatma-1"), (SeedIds.Ahmed, "ahmed-2"));
        var publisher = new RecordingPublisher { FailuresLeft = { ["ahmed-1"] = 1 } };
        await using var db = database.CreateContext();

        var first = await Processor(database, db, publisher).ProcessBatchAsync(Ct);
        var failed = await RowAsync(database, "ahmed-1");
        var beforeBackoff = await Processor(database, db, publisher).ProcessBatchAsync(Ct);
        database.Clock.Advance(TimeSpan.FromMinutes(2));
        var afterBackoff = await Processor(database, db, publisher).ProcessBatchAsync(Ct);

        Assert.Equal(1, first); // Fatma's event is not held back by Ahmed's failure
        Assert.Equal(1, failed.Attempts);
        Assert.Contains("Broker unavailable", failed.LastError, StringComparison.Ordinal);
        Assert.True(failed.NextAttemptAt > database.Clock.GetUtcNow().UtcDateTime.AddMinutes(-2));
        Assert.Equal(0, beforeBackoff); // ahmed-2 never overtakes ahmed-1
        Assert.Equal(2, afterBackoff);
        Assert.Equal(["fatma-1", "ahmed-1", "ahmed-2"], publisher.PublishedLabels);
    }

    [Fact]
    public async Task A_blocked_key_that_fills_the_batch_does_not_starve_the_other_keys()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await AddMessagesAsync(
            database, (SeedIds.Ahmed, "ahmed-1"), (SeedIds.Ahmed, "ahmed-2"), (SeedIds.Ahmed, "ahmed-3"), (SeedIds.Fatma, "fatma-1"));
        var publisher = new RecordingPublisher { FailuresLeft = { ["ahmed-1"] = 1 } };
        await using var db = database.CreateContext();

        var first = await Processor(database, db, publisher, batchSize: 2).ProcessBatchAsync(Ct);
        var second = await Processor(database, db, publisher, batchSize: 2).ProcessBatchAsync(Ct);

        Assert.Equal(0, first);
        Assert.Equal(1, second);
        Assert.Equal(["fatma-1"], publisher.PublishedLabels);
    }

    [Fact]
    public async Task A_poison_message_is_parked_after_max_attempts_and_keeps_only_its_key_blocked()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await AddMessagesAsync(database, (SeedIds.Ahmed, "ahmed-1"), (SeedIds.Ahmed, "ahmed-2"), (SeedIds.Fatma, "fatma-1"));
        var publisher = new RecordingPublisher { FailuresLeft = { ["ahmed-1"] = int.MaxValue } };
        await using var db = database.CreateContext();

        for (var attempt = 0; attempt < 5; attempt++)
        {
            await Processor(database, db, publisher, maxAttempts: 3).ProcessBatchAsync(Ct);
            database.Clock.Advance(TimeSpan.FromMinutes(5));
        }

        await AddMessagesAsync(database, (SeedIds.Fatma, "fatma-2"));
        await Processor(database, db, publisher, maxAttempts: 3).ProcessBatchAsync(Ct);
        var poison = await RowAsync(database, "ahmed-1");
        var waiting = await RowAsync(database, "ahmed-2");

        Assert.Equal(3, poison.Attempts); // capped: no retry once parked
        Assert.NotNull(poison.ParkedAt);
        Assert.Null(poison.NextAttemptAt);
        Assert.Null(poison.PublishedAt);
        Assert.Null(waiting.PublishedAt); // per-patient order is kept until an operator replays or discards the poison
        Assert.Equal(["fatma-1", "fatma-2"], publisher.PublishedLabels);
    }

    [Fact]
    public async Task Published_messages_are_purged_after_the_retention_period_and_the_others_are_kept()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await AddMessagesAsync(database, (SeedIds.Ahmed, "old"), (SeedIds.Fatma, "poison"));
        var publisher = new RecordingPublisher { FailuresLeft = { ["poison"] = int.MaxValue } };
        await using var db = database.CreateContext();
        await Processor(database, db, publisher, maxAttempts: 1).ProcessBatchAsync(Ct);
        database.Clock.Advance(TimeSpan.FromHours(100));
        await AddMessagesAsync(database, (SeedIds.Leila, "recent"), (SeedIds.Leila, "pending"));
        publisher.FailuresLeft["pending"] = int.MaxValue;
        await Processor(database, db, publisher).ProcessBatchAsync(Ct);
        database.Clock.Advance(TimeSpan.FromHours(100));

        var purged = await Processor(database, db, publisher).PurgePublishedAsync(Ct);

        Assert.Equal(1, purged);
        await using var verify = database.CreateContext();
        Assert.Equal(["pending", "poison", "recent"], await verify.OutboxMessages.Select(m => m.CorrelationId).OrderBy(l => l).ToListAsync(Ct));
    }

    [Fact]
    public void CloudEvent_binary_headers_carry_every_attribute_required_by_asyncapi()
    {
        var message = new OutboxMessage
        {
            Id = Guid.Parse("0190a000-0000-7000-8009-000000000004"),
            Topic = OutboxMessageFactory.AppointmentsTopic,
            MessageKey = SeedIds.Leila.ToString(),
            Type = OutboxMessageFactory.AppointmentBookedType,
            Source = OutboxMessageFactory.Source,
            Subject = SeedIds.Leila.ToString(),
            OccurredAt = new DateTime(2026, 11, 17, 10, 21, 7, DateTimeKind.Utc),
            ContentType = "application/json",
            Payload = "{}",
            TraceParent = "00-7b2e4c1d9a8f4e6b8c3d2a1f0e9d8c7b-53995c3f42cd8ad8-01",
            CorrelationId = "0190a000-0000-7000-8005-000000000004",
        };

        var headers = CloudEventHeaders.For(message).ToDictionary(h => h.Key, h => h.Value);

        Assert.Equal("1.0", headers["ce_specversion"]);
        Assert.Equal("0190a000-0000-7000-8009-000000000004", headers["ce_id"]);
        Assert.Equal("/nabd/patient-portal", headers["ce_source"]);
        Assert.Equal("tn.nabd.portal.appointment.booked.v1", headers["ce_type"]);
        Assert.Equal("2026-11-17T10:21:07Z", headers["ce_time"]);
        Assert.Equal(SeedIds.Leila.ToString(), headers["ce_subject"]);
        Assert.Equal("application/json", headers["content-type"]);
        Assert.Equal("00-7b2e4c1d9a8f4e6b8c3d2a1f0e9d8c7b-53995c3f42cd8ad8-01", headers["traceparent"]);
        Assert.Equal("0190a000-0000-7000-8005-000000000004", headers["correlationid"]);
    }
}
