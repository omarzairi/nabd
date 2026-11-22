using System.Text.Json.Nodes;
using PatientPortal.Api.Contract;
using PatientPortal.Domain.Emergency;
using PatientPortal.Domain.Patients;
using PatientPortal.Domain.Practitioners;
using PatientPortal.Domain.Prescriptions;
using PatientPortal.Domain.Scheduling;
using PatientPortal.Infrastructure.Serialization;
using PatientPortal.Tests.Support;

namespace PatientPortal.Tests.Contract;

/// <summary>Every C# enum serialises to exactly the enumeration of the contract schema it implements.</summary>
public sealed class ContractVocabularyTests
{
    private static readonly JsonObject Schemas = (JsonObject)ContractSchemas.Load(TestPaths.OpenApiContract).Document["components"]!["schemas"]!;

    public static TheoryData<string, string[]> Enumerations => new()
    {
        { "Sex", Names<Sex>() },
        { "ClinicalService", Names<ClinicalService>() },
        { "Specialty", Names<Specialty>() },
        { "SlotStatus", Names<SlotStatus>() },
        { "ConsultationMode", Names<ConsultationMode>() },
        { "AppointmentStatus", Names<AppointmentStatus>() },
        { "AppointmentType", Names<AppointmentType>() },
        { "MedicineCategory", Names<MedicineCategory>() },
        { "PrescriptionStatus", Names<PrescriptionStatus>() },
        { "DispatchPriority", Names<DispatchPriority>() },
        { "DispatchStatus", Names<DispatchStatus>() },
    };

    [Theory]
    [MemberData(nameof(Enumerations))]
    public void Enum_spelling_matches_the_contract(string schema, string[] names)
    {
        var expected = Schemas[schema]!["enum"]!.AsArray().Select(v => v!.GetValue<string>()).ToArray();

        Assert.Equal(expected, names);
    }

    [Fact]
    public void Practitioner_role_matches_the_contract()
    {
        var expected = Schemas["Practitioner"]!["properties"]!["role"]!["enum"]!.AsArray().Select(v => v!.GetValue<string>()).ToArray();

        Assert.Equal(expected, Names<PractitionerRole>());
    }

    private static string[] Names<TEnum>()
        where TEnum : struct, Enum => Enum.GetValues<TEnum>().Select(ContractNames<TEnum>.ToName).ToArray();
}
