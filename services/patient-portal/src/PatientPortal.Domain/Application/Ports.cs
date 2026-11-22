using PatientPortal.Domain.Emergency;
using PatientPortal.Domain.Patients;
using PatientPortal.Domain.Practitioners;
using PatientPortal.Domain.Prescriptions;
using PatientPortal.Domain.Scheduling;

namespace PatientPortal.Domain.Application;

/// <summary>Driven port: identifier generation (UUIDv7, RFC 9562).</summary>
public interface IIdGenerator
{
    Guid NewId();
}

/// <summary>
/// Driven port of the write side (<i>Unit of Work</i> + repositories). <see cref="CommitAsync"/> persists every tracked
/// change and the domain events raised by the aggregates (transactional outbox) atomically, and translates a
/// concurrent modification into <see cref="ConcurrencyConflictException"/>.
/// </summary>
public interface IPortalUnitOfWork
{
    Task<Patient?> FindPatientAsync(Guid id, CancellationToken cancellationToken);

    Task<Practitioner?> FindPractitionerAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>Practitioners, optionally of one specialty, ordered by id.</summary>
    Task<IReadOnlyList<Practitioner>> FindPractitionersAsync(Specialty? specialty, CancellationToken cancellationToken);

    Task<Slot?> FindSlotAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>Free slots of the given practitioners and mode overlapping <c>[from, to[</c> and not ended at <paramref name="from"/>, earliest first.</summary>
    Task<IReadOnlyList<Slot>> FindFreeSlotsAsync(
        IReadOnlyCollection<Guid> practitionerIds, ConsultationMode mode, DateTime from, DateTime to, CancellationToken cancellationToken);

    /// <summary>Emergency-reserved slots of a practitioner starting within <c>[from, to[</c> (any status).</summary>
    Task<IReadOnlyList<Slot>> FindEmergencySlotsAsync(Guid practitionerId, DateTime from, DateTime to, CancellationToken cancellationToken);

    Task<Appointment?> FindAppointmentAsync(Guid id, CancellationToken cancellationToken);

    Task<IReadOnlyList<Ambulance>> ListAmbulancesAsync(CancellationToken cancellationToken);

    Task<Ambulance?> FindAmbulanceAsync(string id, CancellationToken cancellationToken);

    Task<AmbulanceDispatch?> FindDispatchAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>Dispatches still on mission (<c>DISPATCHED</c> or <c>ARRIVED</c>).</summary>
    Task<IReadOnlyList<AmbulanceDispatch>> FindOpenDispatchesAsync(CancellationToken cancellationToken);

    void Add(Slot slot);

    void Add(Appointment appointment);

    void Add(AmbulanceDispatch dispatch);

    Task CommitAsync(CancellationToken cancellationToken);

    /// <summary>Forgets every pending change (after a conflict, before retrying on fresh data).</summary>
    void Discard();
}

/// <summary>Offset page request decoded from the opaque cursor.</summary>
public sealed record PageRequest(int Offset, int Limit);

/// <summary>A page of results; <see cref="HasMore"/> drives <c>nextCursor</c> and the <c>Link</c> header.</summary>
public sealed record Page<T>(IReadOnlyList<T> Items, bool HasMore);

/// <summary>Driven port of the read side (no tracking, paginated).</summary>
public interface IPortalQueries
{
    Task<Patient?> GetPatientAsync(Guid id, CancellationToken cancellationToken);

    Task<bool> PatientExistsAsync(Guid id, CancellationToken cancellationToken);

    Task<Page<Practitioner>> ListPractitionersAsync(Specialty? specialty, PageRequest page, CancellationToken cancellationToken);

    Task<bool> PractitionerExistsAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>Slots starting in <c>[from, to[</c>, earliest first.</summary>
    Task<Page<Slot>> ListSlotsAsync(
        Guid practitionerId, DateTime from, DateTime to, SlotStatus status, PageRequest page, CancellationToken cancellationToken);

    /// <summary>Appointments of a patient, most recent first.</summary>
    Task<Page<Appointment>> ListAppointmentsAsync(
        Guid patientId, AppointmentStatus? status, DateTime? from, DateTime? to, PageRequest page, CancellationToken cancellationToken);

    Task<Appointment?> GetAppointmentAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>Prescriptions of a patient, most recent first.</summary>
    Task<Page<Prescription>> ListPrescriptionsAsync(
        Guid patientId, PrescriptionStatus? status, PageRequest page, CancellationToken cancellationToken);

    Task<AmbulanceDispatch?> GetDispatchAsync(Guid id, CancellationToken cancellationToken);
}
