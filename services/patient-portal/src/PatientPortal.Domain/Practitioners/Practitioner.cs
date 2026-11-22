namespace PatientPortal.Domain.Practitioners;

/// <summary>Practitioner specialty (contract <c>Specialty</c>).</summary>
public enum Specialty
{
    Cardiology,
    Pneumology,
    FamilyMedicine,
    Nursing,
}

/// <summary>Professional category (contract <c>Practitioner.role</c>).</summary>
public enum PractitionerRole
{
    Physician,
    Nurse,
}

/// <summary>Practitioner (contract <c>Practitioner</c>, FHIR <c>Practitioner</c> + <c>PractitionerRole</c>). Reference data.</summary>
public sealed class Practitioner
{
    public Practitioner(
        Guid id,
        string? title,
        string givenName,
        string familyName,
        PractitionerRole role,
        Specialty specialty,
        string? conventionCode,
        bool acceptsTeleconsultation)
    {
        Id = id;
        Title = title;
        GivenName = givenName;
        FamilyName = familyName;
        Role = role;
        Specialty = specialty;
        ConventionCode = conventionCode;
        AcceptsTeleconsultation = acceptsTeleconsultation;
    }

    public Guid Id { get; private set; }

    public string? Title { get; private set; }

    public string GivenName { get; private set; }

    public string FamilyName { get; private set; }

    public PractitionerRole Role { get; private set; }

    public Specialty Specialty { get; private set; }

    /// <summary>CNAM convention code (hypothetical format, e.g. <c>CNV-MED-0001</c>).</summary>
    public string? ConventionCode { get; private set; }

    public bool AcceptsTeleconsultation { get; private set; }
}
