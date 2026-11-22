namespace PatientPortal.Domain.Application;

/// <summary>
/// The authenticated caller as the application core sees it (built from the JWT by the API adapter).
/// Role-level access (contract <c>x-required-roles</c>) is enforced at the HTTP edge; this type enforces the
/// resource-level rule of OWASP API1 (BOLA): a patient only reaches their own data.
/// </summary>
public sealed record Actor(
    string Subject,
    IReadOnlySet<string> Roles,
    Guid? PatientId,
    string? ClientId,
    string? Username)
{
    public const string PatientRole = "patient";
    public const string MedecinRole = "medecin";
    public const string InfirmierRole = "infirmier";
    public const string AdminRole = "admin";
    public const string ServiceRole = "service";

    /// <summary>
    /// True when the caller's access derives only from the <c>patient</c> role (no staff or service role):
    /// such a caller is limited to the patient id carried by the <c>patient_id</c> claim.
    /// </summary>
    public bool IsRestrictedToOwnData =>
        !Roles.Contains(MedecinRole) && !Roles.Contains(InfirmierRole) && !Roles.Contains(AdminRole) && !Roles.Contains(ServiceRole);

    /// <summary>Name recorded in events and audit (<c>cancelledBy</c>): user name, else service client id, else subject.</summary>
    public string AuditName => Username ?? ClientId ?? Subject;

    /// <summary>Throws <see cref="ForbiddenException"/> when a patient-only caller targets another patient.</summary>
    public void EnsureCanAccessPatient(Guid patientId)
    {
        if (IsRestrictedToOwnData && PatientId != patientId)
        {
            throw new ForbiddenException("Vous ne pouvez accéder qu'à vos propres données.");
        }
    }
}
