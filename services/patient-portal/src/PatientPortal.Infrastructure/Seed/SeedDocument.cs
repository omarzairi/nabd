namespace PatientPortal.Infrastructure.Seed;

#pragma warning disable CA2227 // YAML DTOs: collections are populated by the deserializer.

/// <summary>Subset of <c>contracts/seed/seed-data.yaml</c> used by the portal (unknown sections are ignored).</summary>
public sealed class SeedDocument
{
    public List<SeedStaff> Staff { get; set; } = [];

    public List<SeedPatient> Patients { get; set; } = [];

    public List<SeedAmbulance> Ambulances { get; set; } = [];

    public string? DefaultDestination { get; set; }

    public List<SeedSlot> Slots { get; set; } = [];

    public List<SeedAppointment> Appointments { get; set; } = [];

    public List<SeedPrescription> Prescriptions { get; set; } = [];

    public SeedCnam? Cnam { get; set; }
}

public sealed class SeedStaff
{
    public string Id { get; set; } = string.Empty;

    public string Kind { get; set; } = string.Empty;

    public string? Role { get; set; }

    public string? Title { get; set; }

    public string GivenName { get; set; } = string.Empty;

    public string FamilyName { get; set; } = string.Empty;

    public string? Specialty { get; set; }

    public string? ConventionCode { get; set; }

    public bool AcceptsTeleconsultation { get; set; }
}

public sealed class SeedPatient
{
    public string Id { get; set; } = string.Empty;

    public string CnamIdentifier { get; set; } = string.Empty;

    public string GivenName { get; set; } = string.Empty;

    public string FamilyName { get; set; } = string.Empty;

    public string BirthDate { get; set; } = string.Empty;

    public string Sex { get; set; } = string.Empty;

    public string Service { get; set; } = string.Empty;

    public string? AttendingPractitionerId { get; set; }

    public string? Phone { get; set; }

    public string? Email { get; set; }

    public string? PreferredLanguage { get; set; }

    public SeedAddress? Address { get; set; }

    public SeedEmergencyContact? EmergencyContact { get; set; }
}

public sealed class SeedAddress
{
    public string Line { get; set; } = string.Empty;

    public string City { get; set; } = string.Empty;

    public string? PostalCode { get; set; }

    public string? Governorate { get; set; }
}

public sealed class SeedEmergencyContact
{
    public string Name { get; set; } = string.Empty;

    public string? Relationship { get; set; }

    public string Phone { get; set; } = string.Empty;
}

public sealed class SeedAmbulance
{
    public string Id { get; set; } = string.Empty;

    public string Label { get; set; } = string.Empty;

    public string Base { get; set; } = string.Empty;

    public int DefaultEtaMinutes { get; set; }
}

public sealed class SeedSlot
{
    public string Id { get; set; } = string.Empty;

    public string PractitionerId { get; set; } = string.Empty;

    /// <summary>Days relative to the load date (day J).</summary>
    public int DayOffset { get; set; }

    public string StartTimeUtc { get; set; } = string.Empty;

    public int DurationMinutes { get; set; }

    public string Mode { get; set; } = string.Empty;

    public string Status { get; set; } = string.Empty;

    public bool EmergencyReserved { get; set; }
}

public sealed class SeedAppointment
{
    public string Id { get; set; } = string.Empty;

    public string PatientId { get; set; } = string.Empty;

    public string PractitionerId { get; set; } = string.Empty;

    public string SlotId { get; set; } = string.Empty;

    public string Status { get; set; } = string.Empty;

    public string Type { get; set; } = string.Empty;

    public string Mode { get; set; } = string.Empty;

    public string? Reason { get; set; }
}

public sealed class SeedPrescription
{
    public string Id { get; set; } = string.Empty;

    public string PatientId { get; set; } = string.Empty;

    public string PrescriberId { get; set; } = string.Empty;

    public string IssuedAt { get; set; } = string.Empty;

    public string? ValidUntil { get; set; }

    public string Status { get; set; } = string.Empty;

    public bool ApciRelated { get; set; }

    public List<SeedPrescriptionLine> Lines { get; set; } = [];
}

public sealed class SeedPrescriptionLine
{
    public int LineNumber { get; set; }

    public string CodePct { get; set; } = string.Empty;

    public string Dosage { get; set; } = string.Empty;

    public int? DurationDays { get; set; }

    public int Quantity { get; set; }
}

public sealed class SeedCnam
{
    public SeedReferenceTables? ReferenceTables { get; set; }
}

public sealed class SeedReferenceTables
{
    public List<SeedMedicine> Medicines { get; set; } = [];
}

public sealed class SeedMedicine
{
    public string CodePct { get; set; } = string.Empty;

    public string BrandName { get; set; } = string.Empty;

    public string Dci { get; set; } = string.Empty;

    public string? AtcCode { get; set; }

    public string Category { get; set; } = string.Empty;

    public bool PriorApprovalRequired { get; set; }
}
