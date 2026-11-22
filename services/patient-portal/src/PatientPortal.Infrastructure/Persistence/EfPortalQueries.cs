using Microsoft.EntityFrameworkCore;
using PatientPortal.Domain.Application;
using PatientPortal.Domain.Emergency;
using PatientPortal.Domain.Patients;
using PatientPortal.Domain.Practitioners;
using PatientPortal.Domain.Prescriptions;
using PatientPortal.Domain.Scheduling;

namespace PatientPortal.Infrastructure.Persistence;

/// <summary>EF Core adapter of the read side: no tracking, offset pages fetched with one extra row to detect a next page.</summary>
public sealed class EfPortalQueries(PortalDbContext db) : IPortalQueries
{
    public Task<Patient?> GetPatientAsync(Guid id, CancellationToken cancellationToken) =>
        db.Patients.AsNoTracking().FirstOrDefaultAsync(p => p.Id == id, cancellationToken);

    public Task<bool> PatientExistsAsync(Guid id, CancellationToken cancellationToken) =>
        db.Patients.AnyAsync(p => p.Id == id, cancellationToken);

    public Task<Page<Practitioner>> ListPractitionersAsync(Specialty? specialty, PageRequest page, CancellationToken cancellationToken) =>
        ToPageAsync(
            db.Practitioners.AsNoTracking()
                .Where(p => specialty == null || p.Specialty == specialty)
                .OrderBy(p => p.FamilyName).ThenBy(p => p.GivenName).ThenBy(p => p.Id),
            page,
            cancellationToken);

    public Task<bool> PractitionerExistsAsync(Guid id, CancellationToken cancellationToken) =>
        db.Practitioners.AnyAsync(p => p.Id == id, cancellationToken);

    public Task<Page<Slot>> ListSlotsAsync(
        Guid practitionerId, DateTime from, DateTime to, SlotStatus status, PageRequest page, CancellationToken cancellationToken) =>
        ToPageAsync(
            db.Slots.AsNoTracking()
                .Where(s => s.PractitionerId == practitionerId && s.Status == status && s.Start >= from && s.Start < to)
                .OrderBy(s => s.Start).ThenBy(s => s.Id),
            page,
            cancellationToken);

    public Task<Page<Appointment>> ListAppointmentsAsync(
        Guid patientId, AppointmentStatus? status, DateTime? from, DateTime? to, PageRequest page, CancellationToken cancellationToken) =>
        ToPageAsync(
            db.Appointments.AsNoTracking()
                .Where(a => a.PatientId == patientId
                    && (status == null || a.Status == status)
                    && (from == null || a.Start >= from)
                    && (to == null || a.Start < to))
                .OrderByDescending(a => a.Start).ThenByDescending(a => a.Id),
            page,
            cancellationToken);

    public Task<Appointment?> GetAppointmentAsync(Guid id, CancellationToken cancellationToken) =>
        db.Appointments.AsNoTracking().FirstOrDefaultAsync(a => a.Id == id, cancellationToken);

    public Task<Page<Prescription>> ListPrescriptionsAsync(
        Guid patientId, PrescriptionStatus? status, PageRequest page, CancellationToken cancellationToken) =>
        ToPageAsync(
            db.Prescriptions.AsNoTracking()
                .Where(p => p.PatientId == patientId && (status == null || p.Status == status))
                .OrderByDescending(p => p.IssuedAt).ThenByDescending(p => p.Id),
            page,
            cancellationToken);

    public Task<AmbulanceDispatch?> GetDispatchAsync(Guid id, CancellationToken cancellationToken) =>
        db.AmbulanceDispatches.AsNoTracking().FirstOrDefaultAsync(d => d.Id == id, cancellationToken);

    private static async Task<Page<T>> ToPageAsync<T>(IQueryable<T> query, PageRequest page, CancellationToken cancellationToken)
    {
        var rows = await query.Skip(page.Offset).Take(page.Limit + 1).ToListAsync(cancellationToken);
        var hasMore = rows.Count > page.Limit;
        if (hasMore)
        {
            rows.RemoveAt(rows.Count - 1);
        }

        return new Page<T>(rows, hasMore);
    }
}
