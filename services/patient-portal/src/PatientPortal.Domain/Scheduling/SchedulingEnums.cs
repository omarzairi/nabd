namespace PatientPortal.Domain.Scheduling;

/// <summary>Slot state (contract <c>SlotStatus</c>).</summary>
public enum SlotStatus
{
    Free,
    Booked,
    Blocked,
}

/// <summary>Consultation modality (contract <c>ConsultationMode</c>).</summary>
public enum ConsultationMode
{
    InPerson,
    Teleconsultation,
}

/// <summary>Appointment state (contract <c>AppointmentStatus</c>).</summary>
public enum AppointmentStatus
{
    Booked,
    Cancelled,
    Completed,
}

/// <summary><c>Routine</c>: booked by the patient or a caregiver; <c>Emergency</c>: booked by the orchestrator.</summary>
public enum AppointmentType
{
    Routine,
    Emergency,
}
