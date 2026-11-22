using PatientPortal.Domain.Common;

namespace PatientPortal.Domain.Patients;

/// <summary>Patient profile (contract <c>Patient</c>, FHIR <c>Patient</c>). Identity is immutable; coordinates evolve.</summary>
public sealed class Patient : AggregateRoot
{
    private Patient()
    {
        CnamIdentifier = GivenName = FamilyName = string.Empty;
    }

    public Guid Id { get; private set; }

    public string CnamIdentifier { get; private set; }

    public string GivenName { get; private set; }

    public string FamilyName { get; private set; }

    public DateOnly BirthDate { get; private set; }

    public Sex Sex { get; private set; }

    public ClinicalService Service { get; private set; }

    public Guid? AttendingPractitionerId { get; private set; }

    // Coordinates are persisted as flat columns; ContactDetails is the value-object view of them.
    public string? Phone { get; private set; }

    public string? Email { get; private set; }

    public string? AddressLine { get; private set; }

    public string? AddressCity { get; private set; }

    public string? AddressPostalCode { get; private set; }

    public string? AddressGovernorate { get; private set; }

    public string? EmergencyContactName { get; private set; }

    public string? EmergencyContactRelationship { get; private set; }

    public string? EmergencyContactPhone { get; private set; }

    public string? PreferredLanguage { get; private set; }

    public DateTime CreatedAt { get; private set; }

    public DateTime UpdatedAt { get; private set; }

    public ContactDetails Contact => new(
        Phone,
        Email,
        AddressLine is null || AddressCity is null ? null : new Address(AddressLine, AddressCity, AddressPostalCode, AddressGovernorate),
        EmergencyContactName is null || EmergencyContactPhone is null
            ? null
            : new EmergencyContact(EmergencyContactName, EmergencyContactRelationship, EmergencyContactPhone),
        PreferredLanguage);

    public static Patient Create(
        Guid id,
        string cnamIdentifier,
        string givenName,
        string familyName,
        DateOnly birthDate,
        Sex sex,
        ClinicalService service,
        Guid? attendingPractitionerId,
        ContactDetails contact,
        DateTime createdAt)
    {
        ArgumentNullException.ThrowIfNull(contact);
        var patient = new Patient
        {
            Id = id,
            CnamIdentifier = cnamIdentifier,
            GivenName = givenName,
            FamilyName = familyName,
            BirthDate = birthDate,
            Sex = sex,
            Service = service,
            AttendingPractitionerId = attendingPractitionerId,
            CreatedAt = createdAt,
            UpdatedAt = createdAt,
        };
        patient.Apply(contact);
        return patient;
    }

    /// <summary>Replaces the coordinates after validating them (result of a JSON Merge Patch).</summary>
    public void UpdateContact(ContactDetails contact, DateTime now)
    {
        ArgumentNullException.ThrowIfNull(contact);
        contact.EnsureValid();
        Apply(contact);
        UpdatedAt = now;
        BumpVersion();
    }

    private void Apply(ContactDetails contact)
    {
        Phone = contact.Phone;
        Email = contact.Email;
        AddressLine = contact.Address?.Line;
        AddressCity = contact.Address?.City;
        AddressPostalCode = contact.Address?.PostalCode;
        AddressGovernorate = contact.Address?.Governorate;
        EmergencyContactName = contact.EmergencyContact?.Name;
        EmergencyContactRelationship = contact.EmergencyContact?.Relationship;
        EmergencyContactPhone = contact.EmergencyContact?.Phone;
        PreferredLanguage = contact.PreferredLanguage;
    }
}
