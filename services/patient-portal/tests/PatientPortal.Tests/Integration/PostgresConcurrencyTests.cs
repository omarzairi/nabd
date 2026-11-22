using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Time.Testing;
using PatientPortal.Domain.Application;
using PatientPortal.Domain.Common;
using PatientPortal.Infrastructure.Idempotency;
using PatientPortal.Infrastructure.Persistence;
using PatientPortal.Infrastructure.Seed;
using PatientPortal.Tests.Support;
using Testcontainers.PostgreSql;

namespace PatientPortal.Tests.Integration;

/// <summary>
/// The same guarantees on PostgreSQL 18, where transactions really run in parallel: migrations apply, concurrent
/// bookings of one slot give one success, and an in-flight idempotency key is reported as in progress.
/// </summary>
[Trait("Category", "Integration")]
public sealed class PostgresConcurrencyTests : IAsyncLifetime
{
    private static readonly Actor Medecin = new("sub-belhadj", new HashSet<string> { Actor.MedecinRole }, null, null, "dr.belhadj");

    private readonly PostgreSqlContainer _postgres = new PostgreSqlBuilder("postgres:18.7-alpine3.24")
        .WithDatabase("portal").WithUsername("portal").WithPassword("portal-test").Build();

    private readonly FakeTimeProvider _clock = new(SqliteTestDatabase.ReferenceNow);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync()
    {
        if (Environment.GetEnvironmentVariable(IntegrationFactAttribute.EnvironmentVariable) != "1")
        {
            return;
        }

        await _postgres.StartAsync();
        await using var db = CreateContext();
        await db.Database.MigrateAsync();
        await SeedImporter.ImportAsync(db, SeedImporter.Read(TestPaths.SeedData), _clock.UtcNow(), CancellationToken.None);
    }

    public async ValueTask DisposeAsync() => await _postgres.DisposeAsync();

    private PortalDbContext CreateContext() => new(
        new DbContextOptionsBuilder<PortalDbContext>()
            .UseNpgsql(_postgres.GetConnectionString(), npgsql => npgsql.MigrationsHistoryTable("__ef_migrations_history"))
            .UseSnakeCaseNamingConvention()
            .Options,
        _clock);

    [IntegrationFact]
    public async Task Concurrent_bookings_of_one_slot_give_exactly_one_success()
    {
        async Task<string> BookAsync(Guid patientId)
        {
            await using var db = CreateContext();
            var service = new AppointmentService(new EfPortalUnitOfWork(db), new UuidV7Generator(_clock), _clock);
            try
            {
                await service.BookAsync(Medecin, patientId, SeedIds.FreeSlotDridi, "Suivi", null, Ct);
                return "201";
            }
            catch (BusinessRuleException ex)
            {
                return ex.Code;
            }
        }

        var results = await Task.WhenAll(
            new[] { SeedIds.Ahmed, SeedIds.Fatma, SeedIds.Mohamed, SeedIds.Leila }.Select(p => Task.Run(() => BookAsync(p))));

        Assert.Single(results, r => r == "201");
        Assert.All(results.Where(r => r != "201"), r => Assert.Equal(DomainErrorCodes.SlotUnavailable, r));
        await using var verify = CreateContext();
        Assert.Equal(1, await verify.Appointments.CountAsync(a => a.SlotId == SeedIds.FreeSlotDridi, Ct));
        Assert.Equal(1, await verify.OutboxMessages.CountAsync(Ct));
    }

    [IntegrationFact]
    public async Task A_key_whose_original_request_is_still_running_is_in_progress()
    {
        await using var first = CreateContext();
        await using var second = CreateContext();

        await using var original = await new EfIdempotencyStore(first, _clock).BeginAsync("sub-1", "key-1", "fingerprint", Ct);
        await using var duplicate = await new EfIdempotencyStore(second, _clock).BeginAsync("sub-1", "key-1", "fingerprint", Ct);

        Assert.Equal(IdempotencyOutcome.New, original.Outcome);
        Assert.Equal(IdempotencyOutcome.InProgress, duplicate.Outcome);
    }
}
