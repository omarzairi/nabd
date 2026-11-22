using System.Text.Json.Serialization;
using PatientPortal.Domain.Emergency;
using PatientPortal.Domain.Patients;
using PatientPortal.Domain.Practitioners;
using PatientPortal.Domain.Prescriptions;
using PatientPortal.Domain.Scheduling;

namespace PatientPortal.Api.Endpoints;

// Response bodies, member for member the schemas of contracts/openapi/patient-portal.v1.yaml (absent = not set).

/// <summary>Contract <c>Patient</c>.</summary>
public sealed record PatientRepresentation(
    Guid Id,
    string CnamIdentifier,
    string GivenName,
    string FamilyName,
    DateOnly BirthDate,
    Sex Sex,
    ClinicalService Service,
    string? Phone,
    string? Email,
    Address? Address,
    EmergencyContact? EmergencyContact,
    string? PreferredLanguage,
    Guid? AttendingPractitionerId,
    DateTime CreatedAt,
    DateTime UpdatedAt)
{
    public static PatientRepresentation From(Patient p)
    {
        ArgumentNullException.ThrowIfNull(p);
        var contact = p.Contact;
        return new(p.Id, p.CnamIdentifier, p.GivenName, p.FamilyName, p.BirthDate, p.Sex, p.Service, contact.Phone, contact.Email,
            contact.Address, contact.EmergencyContact, contact.PreferredLanguage, p.AttendingPractitionerId, p.CreatedAt, p.UpdatedAt);
    }
}

/// <summary>Contract <c>Practitioner</c>.</summary>
public sealed record PractitionerRepresentation(
    Guid Id,
    string? Title,
    string GivenName,
    string FamilyName,
    PractitionerRole Role,
    Specialty Specialty,
    string? ConventionCode,
    bool AcceptsTeleconsultation)
{
    public static PractitionerRepresentation From(Practitioner p)
    {
        ArgumentNullException.ThrowIfNull(p);
        return new(p.Id, p.Title, p.GivenName, p.FamilyName, p.Role, p.Specialty, p.ConventionCode, p.AcceptsTeleconsultation);
    }
}

/// <summary>Contract <c>Slot</c>.</summary>
public sealed record SlotRepresentation(
    Guid Id,
    Guid PractitionerId,
    DateTime Start,
    DateTime End,
    SlotStatus Status,
    ConsultationMode Mode,
    bool EmergencyReserved)
{
    public static SlotRepresentation From(Slot s)
    {
        ArgumentNullException.ThrowIfNull(s);
        return new(s.Id, s.PractitionerId, s.Start, s.End, s.Status, s.Mode, s.EmergencyReserved);
    }
}

/// <summary>Contract <c>Appointment</c>.</summary>
public sealed record AppointmentRepresentation(
    Guid Id,
    Guid PatientId,
    Guid PractitionerId,
    Guid SlotId,
    DateTime Start,
    DateTime End,
    AppointmentStatus Status,
    AppointmentType Type,
    ConsultationMode Mode,
    string? Reason,
    Guid? AlertId,
    Guid? InterventionId,
    DateTime CreatedAt,
    DateTime UpdatedAt,
    DateTime? CancelledAt,
    string? CancellationReason)
{
    public static AppointmentRepresentation From(Appointment a)
    {
        ArgumentNullException.ThrowIfNull(a);
        return new(a.Id, a.PatientId, a.PractitionerId, a.SlotId, a.Start, a.End, a.Status, a.Type, a.Mode, a.Reason, a.AlertId,
            a.InterventionId, a.CreatedAt, a.UpdatedAt, a.CancelledAt, a.CancellationReason);
    }
}

/// <summary>Contract <c>PrescriptionLine</c>.</summary>
public sealed record PrescriptionLineRepresentation(
    int LineNumber,
    string CodePct,
    string BrandName,
    string Dci,
    string? AtcCode,
    MedicineCategory Category,
    string Dosage,
    int? DurationDays,
    int Quantity,
    bool PriorApprovalRequired);

/// <summary>Contract <c>Prescription</c>.</summary>
public sealed record PrescriptionRepresentation(
    Guid Id,
    Guid PatientId,
    Guid PrescriberId,
    string? PrescriberConventionCode,
    DateTime IssuedAt,
    DateOnly? ValidUntil,
    PrescriptionStatus Status,
    bool ApciRelated,
    IReadOnlyList<PrescriptionLineRepresentation> Lines)
{
    public static PrescriptionRepresentation From(Prescription p)
    {
        ArgumentNullException.ThrowIfNull(p);
        return new(p.Id, p.PatientId, p.PrescriberId, p.PrescriberConventionCode, p.IssuedAt, p.ValidUntil, p.Status, p.ApciRelated,
            p.Lines.OrderBy(l => l.LineNumber).Select(l => new PrescriptionLineRepresentation(
                l.LineNumber, l.CodePct, l.BrandName, l.Dci, l.AtcCode, l.Category, l.Dosage, l.DurationDays, l.Quantity, l.PriorApprovalRequired)).ToList());
    }
}

/// <summary>Contract <c>AmbulanceDispatch</c>.</summary>
public sealed record AmbulanceDispatchRepresentation(
    Guid Id,
    Guid PatientId,
    Guid AlertId,
    Guid InterventionId,
    string AmbulanceId,
    DispatchStatus Status,
    DispatchPriority Priority,
    string? Reason,
    Address PickupAddress,
    string? Destination,
    int EtaMinutes,
    DateTime DispatchedAt,
    DateTime? CancelledAt,
    string? CancellationReason)
{
    public static AmbulanceDispatchRepresentation From(AmbulanceDispatch d)
    {
        ArgumentNullException.ThrowIfNull(d);
        return new(d.Id, d.PatientId, d.AlertId, d.InterventionId, d.AmbulanceId, d.Status, d.Priority, d.Reason, d.PickupAddress,
            d.Destination, d.EtaMinutes, d.DispatchedAt, d.CancelledAt, d.CancellationReason);
    }
}

/// <summary>Contract <c>*Page</c>: <c>nextCursor</c> is always present (<c>null</c> on the last page).</summary>
public sealed record PageRepresentation<T>(
    IReadOnlyList<T> Items,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] string? NextCursor);
