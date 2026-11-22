using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using PatientPortal.Domain.Application;
using PatientPortal.Domain.Common;
using PatientPortal.Domain.Emergency;
using PatientPortal.Domain.Patients;
using PatientPortal.Domain.Practitioners;
using PatientPortal.Domain.Prescriptions;
using PatientPortal.Domain.Scheduling;
using PatientPortal.Infrastructure.Idempotency;
using PatientPortal.Infrastructure.Outbox;

namespace PatientPortal.Infrastructure.Persistence;

/// <summary>
/// EF Core context of the portal database. <see cref="SaveChangesAsync(bool, CancellationToken)"/> turns the domain
/// events of the tracked aggregates into outbox rows, so the state change and its events commit in one transaction.
/// </summary>
public sealed class PortalDbContext(DbContextOptions<PortalDbContext> options, TimeProvider clock) : DbContext(options)
{
    public DbSet<Patient> Patients => Set<Patient>();

    public DbSet<Practitioner> Practitioners => Set<Practitioner>();

    public DbSet<Slot> Slots => Set<Slot>();

    public DbSet<Appointment> Appointments => Set<Appointment>();

    public DbSet<Prescription> Prescriptions => Set<Prescription>();

    public DbSet<Ambulance> Ambulances => Set<Ambulance>();

    public DbSet<AmbulanceDispatch> AmbulanceDispatches => Set<AmbulanceDispatch>();

    public DbSet<OutboxMessage> OutboxMessages => Set<OutboxMessage>();

    public DbSet<IdempotencyRecord> IdempotencyRecords => Set<IdempotencyRecord>();

    public override int SaveChanges(bool acceptAllChangesOnSuccess) =>
        throw new NotSupportedException("Use SaveChangesAsync: the portal never blocks a thread on I/O.");

    public override async Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    {
        var aggregates = ChangeTracker.Entries<AggregateRoot>()
            .Select(entry => entry.Entity)
            .Where(aggregate => aggregate.DomainEvents.Count > 0)
            .ToList();
        var now = clock.UtcNow();
        var outboxEntries = new List<EntityEntry<OutboxMessage>>();
        foreach (var domainEvent in aggregates.SelectMany(aggregate => aggregate.DomainEvents))
        {
            outboxEntries.Add(OutboxMessages.Add(OutboxMessageFactory.Create(domainEvent, now)));
        }

        try
        {
            var written = await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
            aggregates.ForEach(aggregate => aggregate.ClearDomainEvents());
            return written;
        }
        catch
        {
            // Nothing was committed: forget the outbox rows so that a retry does not enqueue them twice.
            outboxEntries.ForEach(entry => entry.State = EntityState.Detached);
            throw;
        }
    }

    protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
    {
        ArgumentNullException.ThrowIfNull(configurationBuilder);
        PortalModel.ConfigureConventions(configurationBuilder);
    }

    protected override void OnModelCreating(ModelBuilder modelBuilder) => PortalModel.Configure(modelBuilder);
}
