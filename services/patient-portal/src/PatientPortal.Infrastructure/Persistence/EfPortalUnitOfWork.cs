using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using PatientPortal.Domain.Application;
using PatientPortal.Domain.Emergency;
using PatientPortal.Domain.Patients;
using PatientPortal.Domain.Practitioners;
using PatientPortal.Domain.Scheduling;

namespace PatientPortal.Infrastructure.Persistence;

/// <summary>EF Core adapter of <see cref="IPortalUnitOfWork"/> (tracked entities, one transaction per commit).</summary>
public sealed class EfPortalUnitOfWork(PortalDbContext db) : IPortalUnitOfWork
{
    private const int SqliteConstraintUnique = 2067;
    private const int SqliteConstraintPrimaryKey = 1555;

    public Task<Patient?> FindPatientAsync(Guid id, CancellationToken cancellationToken) =>
        db.Patients.FirstOrDefaultAsync(p => p.Id == id, cancellationToken);

    public Task<Practitioner?> FindPractitionerAsync(Guid id, CancellationToken cancellationToken) =>
        db.Practitioners.FirstOrDefaultAsync(p => p.Id == id, cancellationToken);

    public async Task<IReadOnlyList<Practitioner>> FindPractitionersAsync(Specialty? specialty, CancellationToken cancellationToken) =>
        await db.Practitioners
            .Where(p => specialty == null || p.Specialty == specialty)
            .OrderBy(p => p.Id)
            .ToListAsync(cancellationToken);

    public Task<Slot?> FindSlotAsync(Guid id, CancellationToken cancellationToken) =>
        db.Slots.FirstOrDefaultAsync(s => s.Id == id, cancellationToken);

    public async Task<IReadOnlyList<Slot>> FindFreeSlotsAsync(
        IReadOnlyCollection<Guid> practitionerIds, ConsultationMode mode, DateTime from, DateTime to, CancellationToken cancellationToken) =>
        await db.Slots
            .Where(s => practitionerIds.Contains(s.PractitionerId)
                && s.Mode == mode
                && s.Status == SlotStatus.Free
                && s.Start < to
                && s.End > from)
            .OrderBy(s => s.Start)
            .ThenBy(s => s.Id)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<Slot>> FindEmergencySlotsAsync(
        Guid practitionerId, DateTime from, DateTime to, CancellationToken cancellationToken) =>
        await db.Slots
            .Where(s => s.PractitionerId == practitionerId && s.EmergencyReserved && s.Start >= from && s.Start < to)
            .ToListAsync(cancellationToken);

    public Task<Appointment?> FindAppointmentAsync(Guid id, CancellationToken cancellationToken) =>
        db.Appointments.FirstOrDefaultAsync(a => a.Id == id, cancellationToken);

    public async Task<IReadOnlyList<Ambulance>> ListAmbulancesAsync(CancellationToken cancellationToken) =>
        await db.Ambulances.OrderBy(a => a.Id).ToListAsync(cancellationToken);

    public Task<Ambulance?> FindAmbulanceAsync(string id, CancellationToken cancellationToken) =>
        db.Ambulances.FirstOrDefaultAsync(a => a.Id == id, cancellationToken);

    public Task<AmbulanceDispatch?> FindDispatchAsync(Guid id, CancellationToken cancellationToken) =>
        db.AmbulanceDispatches.FirstOrDefaultAsync(d => d.Id == id, cancellationToken);

    public async Task<IReadOnlyList<AmbulanceDispatch>> FindOpenDispatchesAsync(CancellationToken cancellationToken) =>
        await db.AmbulanceDispatches
            .Where(d => d.Status == DispatchStatus.Dispatched || d.Status == DispatchStatus.Arrived)
            .OrderBy(d => d.DispatchedAt)
            .ToListAsync(cancellationToken);

    public void Add(Slot slot) => db.Slots.Add(slot);

    public void Add(Appointment appointment) => db.Appointments.Add(appointment);

    public void Add(AmbulanceDispatch dispatch) => db.AmbulanceDispatches.Add(dispatch);

    public async Task CommitAsync(CancellationToken cancellationToken)
    {
        try
        {
            // Inside an outer transaction (idempotent POST), EF Core wraps this save in a savepoint: a failure rolls
            // back to it and the transaction stays usable for a retry.
            await db.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateConcurrencyException ex)
        {
            throw new ConcurrencyConflictException(EntityNames(ex), ex);
        }
        catch (DbUpdateException ex) when (IsUniqueViolation(ex))
        {
            throw new ConcurrencyConflictException(EntityNames(ex), ex);
        }
    }

    public void Discard() => db.ChangeTracker.Clear();

    internal static bool IsUniqueViolation(DbUpdateException exception) => exception.InnerException switch
    {
        PostgresException pg => pg.SqlState == PostgresErrorCodes.UniqueViolation,
        SqliteException sqlite => sqlite.SqliteExtendedErrorCode is SqliteConstraintUnique or SqliteConstraintPrimaryKey,
        _ => false,
    };

    private static List<string> EntityNames(DbUpdateException exception) =>
        exception.Entries.Select(entry => entry.Metadata.ClrType.Name).Distinct(StringComparer.Ordinal).ToList();
}
