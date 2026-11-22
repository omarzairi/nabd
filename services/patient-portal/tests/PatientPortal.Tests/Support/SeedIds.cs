namespace PatientPortal.Tests.Support;

/// <summary>Fixed identifiers of contracts/seed/seed-data.yaml.</summary>
public static class SeedIds
{
    public static readonly Guid Ahmed = Patient(1);
    public static readonly Guid Fatma = Patient(2);
    public static readonly Guid Mohamed = Patient(3);
    public static readonly Guid Leila = Patient(4);
    public static readonly Guid Youssef = Patient(5);

    public static readonly Guid DrBelhadj = Staff(1);
    public static readonly Guid DrChaabane = Staff(2);
    public static readonly Guid DrDridi = Staff(3);
    public static readonly Guid NurseAyari = Staff(4);

    /// <summary>Dr Belhadj, J+1 08:00, BOOKED by Ahmed (appointment 1).</summary>
    public static readonly Guid SlotBookedByAhmed = Slot(1);

    /// <summary>Dr Belhadj, J+1 08:30, FREE, in person.</summary>
    public static readonly Guid FreeSlotBelhadjInPerson = Slot(2);

    /// <summary>Dr Belhadj, J+1 09:00, FREE, teleconsultation.</summary>
    public static readonly Guid FreeSlotBelhadjTele = Slot(3);

    /// <summary>Dr Belhadj, J+2 14:00, FREE, in person.</summary>
    public static readonly Guid FreeSlotBelhadjJ2 = Slot(4);

    /// <summary>Dr Dridi, J+1 10:00, FREE, in person.</summary>
    public static readonly Guid FreeSlotDridi = Slot(8);

    /// <summary>Dr Belhadj, J 10:30, FREE, emergency-reserved teleconsultation (15 min).</summary>
    public static readonly Guid EmergencySlotBelhadj = Slot(9);

    /// <summary>Dr Belhadj, J+3 08:00, BLOCKED.</summary>
    public static readonly Guid BlockedSlot = Slot(12);

    public static readonly Guid AhmedAppointment = Appointment(1);
    public static readonly Guid FatmaAppointment = Appointment(2);
    public static readonly Guid MohamedCompletedAppointment = Appointment(3);

    public static Guid Patient(int n) => Guid.Parse($"0190a000-0000-7000-8000-{n:D12}");

    public static Guid Staff(int n) => Guid.Parse($"0190a000-0000-7000-8001-{n:D12}");

    public static Guid Slot(int n) => Guid.Parse($"0190a000-0000-7000-8002-{n:D12}");

    public static Guid Appointment(int n) => Guid.Parse($"0190a000-0000-7000-8003-{n:D12}");
}
