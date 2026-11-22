namespace PatientPortal.Domain.Prescriptions;

/// <summary>Prescription state (contract <c>PrescriptionStatus</c>).</summary>
public enum PrescriptionStatus
{
    Active,
    Completed,
    Cancelled,
}

/// <summary>CNAM medicine class: V vital (100 %), E essential (85 %), I intermediate (40 %), not reimbursable.</summary>
public enum MedicineCategory
{
    V,
    E,
    I,
    NotReimbursable,
}

/// <summary>Prescription (contract <c>Prescription</c>). Read-only in the portal: loaded from the shared seed data.</summary>
public sealed class Prescription
{
    private readonly List<PrescriptionLine> _lines = [];

    public Prescription(
        Guid id,
        Guid patientId,
        Guid prescriberId,
        string? prescriberConventionCode,
        DateTime issuedAt,
        DateOnly? validUntil,
        PrescriptionStatus status,
        bool apciRelated)
    {
        Id = id;
        PatientId = patientId;
        PrescriberId = prescriberId;
        PrescriberConventionCode = prescriberConventionCode;
        IssuedAt = issuedAt;
        ValidUntil = validUntil;
        Status = status;
        ApciRelated = apciRelated;
    }

    public Guid Id { get; private set; }

    public Guid PatientId { get; private set; }

    public Guid PrescriberId { get; private set; }

    public string? PrescriberConventionCode { get; private set; }

    public DateTime IssuedAt { get; private set; }

    public DateOnly? ValidUntil { get; private set; }

    public PrescriptionStatus Status { get; private set; }

    /// <summary>Linked to one of the patient's APCI (100 % coverage, outside the annual ceiling).</summary>
    public bool ApciRelated { get; private set; }

    public IReadOnlyList<PrescriptionLine> Lines => _lines;

    public void AddLine(PrescriptionLine line) => _lines.Add(line);
}

/// <summary>Prescription line (contract <c>PrescriptionLine</c>, FHIR <c>MedicationRequest</c>). CODE_PCT are fictitious.</summary>
public sealed class PrescriptionLine
{
    public PrescriptionLine(
        int lineNumber,
        string codePct,
        string brandName,
        string dci,
        string? atcCode,
        MedicineCategory category,
        string dosage,
        int? durationDays,
        int quantity,
        bool priorApprovalRequired)
    {
        LineNumber = lineNumber;
        CodePct = codePct;
        BrandName = brandName;
        Dci = dci;
        AtcCode = atcCode;
        Category = category;
        Dosage = dosage;
        DurationDays = durationDays;
        Quantity = quantity;
        PriorApprovalRequired = priorApprovalRequired;
    }

    public int LineNumber { get; private set; }

    public string CodePct { get; private set; }

    public string BrandName { get; private set; }

    /// <summary>International non-proprietary name (DCI).</summary>
    public string Dci { get; private set; }

    public string? AtcCode { get; private set; }

    public MedicineCategory Category { get; private set; }

    public string Dosage { get; private set; }

    public int? DurationDays { get; private set; }

    public int Quantity { get; private set; }

    public bool PriorApprovalRequired { get; private set; }
}
