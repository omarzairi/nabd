using PatientPortal.Domain.Patients;

namespace PatientPortal.Domain.Application;

/// <summary>Use case <c>updatePatient</c>: optimistic concurrency + partial update of the coordinates.</summary>
public sealed class PatientProfileService(IPortalUnitOfWork unitOfWork, TimeProvider clock)
{
    /// <param name="applyPatch">Computes the new coordinates from the current ones (JSON Merge Patch at the HTTP edge).</param>
    public async Task<Patient> UpdateContactAsync(
        Actor actor,
        Guid patientId,
        VersionPrecondition precondition,
        Func<ContactDetails, ContactDetails> applyPatch,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        ArgumentNullException.ThrowIfNull(precondition);
        ArgumentNullException.ThrowIfNull(applyPatch);
        actor.EnsureCanAccessPatient(patientId);

        var patient = await unitOfWork.FindPatientAsync(patientId, cancellationToken)
            ?? throw PortalReadService.PatientNotFound(patientId);
        if (!precondition.Matches(patient.Version))
        {
            throw new PreconditionFailedException();
        }

        patient.UpdateContact(applyPatch(patient.Contact), clock.UtcNow());
        try
        {
            await unitOfWork.CommitAsync(cancellationToken);
        }
        catch (ConcurrencyConflictException ex)
        {
            // Another request updated the profile between our read and our write: our If-Match is now stale.
            throw new PreconditionFailedException("La ressource a été modifiée en parallèle ; relisez-la puis réessayez.", ex);
        }

        return patient;
    }
}
