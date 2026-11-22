using PatientPortal.Domain.Common;
using PatientPortal.Domain.Patients;

namespace PatientPortal.Tests.Domain;

public sealed class PatientContactTests
{
    private static readonly DateTime Now = new(2026, 11, 17, 10, 0, 0, DateTimeKind.Utc);

    private static Patient Ahmed() => Patient.Create(
        Guid.Parse("0190a000-0000-7000-8000-000000000001"), "1987654301", "Ahmed", "Ben Salah", new DateOnly(1959, 3, 14),
        Sex.Male, ClinicalService.Cardiology, Guid.Parse("0190a000-0000-7000-8001-000000000001"),
        new ContactDetails("+21620000001", "ahmed.bensalah@nabd.example", new Address("12 rue de la Liberté", "Tunis", "1002", "Tunis"),
            new EmergencyContact("Sonia Ben Salah", "Épouse", "+21620000011"), "fr"),
        Now.AddDays(-30));

    [Fact]
    public void Updating_contact_details_bumps_the_version_and_the_update_time()
    {
        var patient = Ahmed();
        var updated = patient.Contact with { Phone = "+21620000101", Email = null };

        patient.UpdateContact(updated, Now);

        Assert.Equal("+21620000101", patient.Contact.Phone);
        Assert.Null(patient.Contact.Email);
        Assert.Equal(2, patient.Version);
        Assert.Equal(Now, patient.UpdatedAt);
    }

    [Theory]
    [InlineData("0021620000101", "phone")]
    [InlineData("+216", "phone")]
    [InlineData("pas-un-email", "email")]
    [InlineData("klingon", "preferredLanguage")]
    public void Invalid_contact_details_are_rejected_field_by_field(string value, string field)
    {
        var patient = Ahmed();
        var updated = field switch
        {
            "phone" => patient.Contact with { Phone = value },
            "email" => patient.Contact with { Email = value },
            _ => patient.Contact with { PreferredLanguage = value },
        };

        var error = Assert.Throws<DomainValidationException>(() => patient.UpdateContact(updated, Now));

        Assert.Contains(error.Errors, e => e.Field == field);
        Assert.Equal(1, patient.Version);
    }

    [Fact]
    public void Address_and_emergency_contact_are_validated()
    {
        var patient = Ahmed();
        var updated = patient.Contact with
        {
            Address = new Address("", "Tunis", "10020", null),
            EmergencyContact = new EmergencyContact("Sonia", null, "123"),
        };

        var error = Assert.Throws<DomainValidationException>(() => patient.UpdateContact(updated, Now));

        Assert.Contains(error.Errors, e => e.Field == "address.line");
        Assert.Contains(error.Errors, e => e.Field == "address.postalCode");
        Assert.Contains(error.Errors, e => e.Field == "emergencyContact.phone");
    }
}
