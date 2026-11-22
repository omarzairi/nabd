namespace PatientPortal.Domain.Patients;

/// <summary>Administrative sex (contract <c>Sex</c>).</summary>
public enum Sex
{
    Male,
    Female,
}

/// <summary>Hospital department following the patient (contract <c>ClinicalService</c>).</summary>
public enum ClinicalService
{
    Cardiology,
    Pneumology,
    Endocrinology,
    Geriatrics,
    Emergency,
}
