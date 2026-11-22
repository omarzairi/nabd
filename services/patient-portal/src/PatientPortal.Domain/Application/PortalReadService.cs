using PatientPortal.Domain.Emergency;
using PatientPortal.Domain.Patients;
using PatientPortal.Domain.Practitioners;
using PatientPortal.Domain.Prescriptions;
using PatientPortal.Domain.Scheduling;

namespace PatientPortal.Domain.Application;

/// <summary>Read use cases (CQRS read side): resource-level authorization first, then existence, then data.</summary>
public sealed class PortalReadService(IPortalQueries queries)
{
    public async Task<Patient> GetPatientAsync(Actor actor, Guid patientId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        actor.EnsureCanAccessPatient(patientId);
        return await queries.GetPatientAsync(patientId, cancellationToken) ?? throw PatientNotFound(patientId);
    }

    public Task<Page<Practitioner>> ListPractitionersAsync(Specialty? specialty, PageRequest page, CancellationToken cancellationToken) =>
        queries.ListPractitionersAsync(specialty, page, cancellationToken);

    public async Task<Page<Slot>> ListSlotsAsync(
        Guid practitionerId, DateTime from, DateTime to, SlotStatus status, PageRequest page, CancellationToken cancellationToken)
    {
        if (!await queries.PractitionerExistsAsync(practitionerId, cancellationToken))
        {
            throw new NotFoundException("praticien", practitionerId.ToString());
        }

        return await queries.ListSlotsAsync(practitionerId, from, to, status, page, cancellationToken);
    }

    public async Task<Page<Appointment>> ListAppointmentsAsync(
        Actor actor,
        Guid patientId,
        AppointmentStatus? status,
        DateTime? from,
        DateTime? to,
        PageRequest page,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        actor.EnsureCanAccessPatient(patientId);
        await EnsurePatientExistsAsync(patientId, cancellationToken);
        return await queries.ListAppointmentsAsync(patientId, status, from, to, page, cancellationToken);
    }

    public async Task<Appointment> GetAppointmentAsync(Actor actor, Guid appointmentId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        var appointment = await queries.GetAppointmentAsync(appointmentId, cancellationToken)
            ?? throw new NotFoundException("rendez-vous", appointmentId.ToString());
        actor.EnsureCanAccessPatient(appointment.PatientId);
        return appointment;
    }

    public async Task<Page<Prescription>> ListPrescriptionsAsync(
        Actor actor, Guid patientId, PrescriptionStatus? status, PageRequest page, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        actor.EnsureCanAccessPatient(patientId);
        await EnsurePatientExistsAsync(patientId, cancellationToken);
        return await queries.ListPrescriptionsAsync(patientId, status, page, cancellationToken);
    }

    public async Task<AmbulanceDispatch> GetDispatchAsync(Guid dispatchId, CancellationToken cancellationToken) =>
        await queries.GetDispatchAsync(dispatchId, cancellationToken)
            ?? throw new NotFoundException("envoi d'ambulance", dispatchId.ToString());

    internal static NotFoundException PatientNotFound(Guid patientId) => new("patient", patientId.ToString());

    private async Task EnsurePatientExistsAsync(Guid patientId, CancellationToken cancellationToken)
    {
        if (!await queries.PatientExistsAsync(patientId, cancellationToken))
        {
            throw PatientNotFound(patientId);
        }
    }
}
