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

        public int FailuresLeft { get; set; }

        public Task PublishAsync(OutboxMessage message, CancellationToken cancellationToken)
        {
            if (FailuresLeft > 0)
            {
                FailuresLeft--;
                throw new InvalidOperationException("Broker unavailable");
            }

            Published.Add(message);
            return Task.CompletedTask;
        }
    }

    private static async Task BookTwoAppointmentsAsync(SqliteTestDatabase database)
    {
        await using var db = database.CreateContext();
        var service = new AppointmentService(new EfPortalUnitOfWork(db), new UuidV7Generator(database.Clock), database.Clock);
        await service.BookAsync(Medecin, SeedIds.Ahmed, SeedIds.FreeSlotBelhadjInPerson, "Premier", null, Ct);
        database.Clock.Advance(TimeSpan.FromSeconds(1));
        await service.BookAsync(Medecin, SeedIds.Fatma, SeedIds.FreeSlotDridi, "Second", null, Ct);
    }

    private static OutboxProcessor Processor(SqliteTestDatabase database, PortalDbContext db, IEventPublisher publisher) =>
        new(db, publisher, database.Clock, new OutboxOptions { BatchSize = 10 }, NullLogger<OutboxProcessor>.Instance);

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
    public async Task A_failure_stops_the_batch_and_is_retried_after_a_backoff()
    {
        await using var database = await SqliteTestDatabase.CreateAsync();
        await BookTwoAppointmentsAsync(database);
        var publisher = new RecordingPublisher { FailuresLeft = 1 };
        await using var db = database.CreateContext();

        var first = await Processor(database, db, publisher).ProcessBatchAsync(Ct);
        await using (var verify = database.CreateContext())
        {
            var failed = await verify.OutboxMessages.OrderBy(m => m.CreatedAt).FirstAsync(Ct);
            Assert.Equal(1, failed.Attempts);
            Assert.Contains("Broker unavailable", failed.LastError, StringComparison.Ordinal);
            Assert.True(failed.NextAttemptAt > database.Clock.GetUtcNow().UtcDateTime);
            Assert.Equal(0, await verify.OutboxMessages.CountAsync(m => m.PublishedAt != null, Ct));
        }

        var beforeBackoff = await Processor(database, db, publisher).ProcessBatchAsync(Ct);
        database.Clock.Advance(TimeSpan.FromMinutes(2));
        var afterBackoff = await Processor(database, db, publisher).ProcessBatchAsync(Ct);

        Assert.Equal(0, first);
        Assert.Equal(0, beforeBackoff); // the head of the queue is still waiting: nothing overtakes it
        Assert.Equal(2, afterBackoff);
        Assert.Equal([SeedIds.Ahmed.ToString(), SeedIds.Fatma.ToString()], publisher.Published.Select(m => m.MessageKey));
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
