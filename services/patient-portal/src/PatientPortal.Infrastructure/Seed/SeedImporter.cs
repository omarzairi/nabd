using System.Globalization;
using Microsoft.EntityFrameworkCore;
using PatientPortal.Domain.Application;
using PatientPortal.Domain.Emergency;
using PatientPortal.Domain.Patients;
using PatientPortal.Domain.Practitioners;
using PatientPortal.Domain.Prescriptions;
using PatientPortal.Domain.Scheduling;
using PatientPortal.Infrastructure.Persistence;
using PatientPortal.Infrastructure.Serialization;
using YamlDotNet.Serialization;
using YamlDotNet.Serialization.NamingConventions;

namespace PatientPortal.Infrastructure.Seed;

/// <summary>
/// Loads the shared fictitious data set (<c>contracts/seed/seed-data.yaml</c>, design spec §5) into the portal
/// database. Idempotent: a row whose id already exists is left untouched (so restarts never overwrite what users
/// changed, nor move slots whose dates are relative to the first load day).
/// </summary>
public static class SeedImporter
{
    public static SeedDocument Read(string path)
    {
        var deserializer = new DeserializerBuilder()
            .WithNamingConvention(CamelCaseNamingConvention.Instance)
            .IgnoreUnmatchedProperties()
            .Build();
        using var reader = File.OpenText(path);
        return deserializer.Deserialize<SeedDocument>(reader);
    }

    /// <summary>Inserts the missing rows; slot dates are <c>loadDate + dayOffset</c> at <c>startTimeUtc</c>.</summary>
    public static async Task<int> ImportAsync(PortalDbContext db, SeedDocument seed, DateTime now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(seed);
        var loadDate = DateOnly.FromDateTime(now);
        var inserted = 0;

        var practitioners = seed.Staff.Where(s => s.Kind == "PRACTITIONER").ToList();
        var knownPractitioners = await db.Practitioners.Select(p => p.Id).ToListAsync(cancellationToken);
        foreach (var staff in practitioners.Where(s => !knownPractitioners.Contains(Guid.Parse(s.Id))))
        {
            db.Practitioners.Add(new Practitioner(
                Guid.Parse(staff.Id), staff.Title, staff.GivenName, staff.FamilyName, ContractNames<PractitionerRole>.Parse(staff.Role!),
                ContractNames<Specialty>.Parse(staff.Specialty!), staff.ConventionCode, staff.AcceptsTeleconsultation));
            inserted++;
        }

        var knownPatients = await db.Patients.Select(p => p.Id).ToListAsync(cancellationToken);
        foreach (var p in seed.Patients.Where(p => !knownPatients.Contains(Guid.Parse(p.Id))))
        {
            var contact = new ContactDetails(
                p.Phone,
                p.Email,
                p.Address is null ? null : new Address(p.Address.Line, p.Address.City, p.Address.PostalCode, p.Address.Governorate),
                p.EmergencyContact is null ? null : new EmergencyContact(p.EmergencyContact.Name, p.EmergencyContact.Relationship, p.EmergencyContact.Phone),
                p.PreferredLanguage);
            db.Patients.Add(Patient.Create(
                Guid.Parse(p.Id), p.CnamIdentifier, p.GivenName, p.FamilyName, DateOnly.Parse(p.BirthDate, CultureInfo.InvariantCulture),
                ContractNames<Sex>.Parse(p.Sex), ContractNames<ClinicalService>.Parse(p.Service),
                p.AttendingPractitionerId is null ? null : Guid.Parse(p.AttendingPractitionerId), contact, now));
            inserted++;
        }

        var knownAmbulances = await db.Ambulances.Select(a => a.Id).ToListAsync(cancellationToken);
        foreach (var a in seed.Ambulances.Where(a => !knownAmbulances.Contains(a.Id)))
        {
            db.Ambulances.Add(new Ambulance(a.Id, a.Label, a.Base, a.DefaultEtaMinutes));
            inserted++;
        }

        var knownSlots = await db.Slots.Select(s => s.Id).ToListAsync(cancellationToken);
        var slots = seed.Slots.ToDictionary(s => Guid.Parse(s.Id), s => ToSlot(s, loadDate));
        foreach (var slot in slots.Values.Where(s => !knownSlots.Contains(s.Id)))
        {
            db.Slots.Add(slot);
            inserted++;
        }

        var knownAppointments = await db.Appointments.Select(a => a.Id).ToListAsync(cancellationToken);
        foreach (var a in seed.Appointments.Where(a => !knownAppointments.Contains(Guid.Parse(a.Id))))
        {
            // Dates follow the slot as it is stored (it may have been loaded on an earlier day).
            var slotId = Guid.Parse(a.SlotId);
            var slot = await db.Slots.FirstOrDefaultAsync(s => s.Id == slotId, cancellationToken) ?? slots[slotId];
            var bookedAt = slot.Start.AddDays(-1) < now ? slot.Start.AddDays(-1) : now;
            db.Appointments.Add(Appointment.Restore(
                Guid.Parse(a.Id), Guid.Parse(a.PatientId), slot, ContractNames<AppointmentStatus>.Parse(a.Status),
                ContractNames<AppointmentType>.Parse(a.Type), a.Reason, bookedAt));
            inserted++;
        }

        var medicines = (seed.Cnam?.ReferenceTables?.Medicines ?? []).ToDictionary(m => m.CodePct, StringComparer.Ordinal);
        var conventionCodes = practitioners.ToDictionary(s => Guid.Parse(s.Id), s => s.ConventionCode);
        var knownPrescriptions = await db.Prescriptions.Select(p => p.Id).ToListAsync(cancellationToken);
        foreach (var p in seed.Prescriptions.Where(p => !knownPrescriptions.Contains(Guid.Parse(p.Id))))
        {
            var prescriberId = Guid.Parse(p.PrescriberId);
            var prescription = new Prescription(
                Guid.Parse(p.Id), Guid.Parse(p.PatientId), prescriberId, conventionCodes.GetValueOrDefault(prescriberId),
                DateTimeOffset.Parse(p.IssuedAt, CultureInfo.InvariantCulture).UtcDateTime,
                p.ValidUntil is null ? null : DateOnly.Parse(p.ValidUntil, CultureInfo.InvariantCulture),
                ContractNames<PrescriptionStatus>.Parse(p.Status), p.ApciRelated);
            foreach (var line in p.Lines)
            {
                var medicine = medicines[line.CodePct];
                prescription.AddLine(new PrescriptionLine(
                    line.LineNumber, line.CodePct, medicine.BrandName, medicine.Dci, medicine.AtcCode, ToCategory(medicine.Category),
                    line.Dosage, line.DurationDays, line.Quantity, medicine.PriorApprovalRequired));
            }

            db.Prescriptions.Add(prescription);
            inserted++;
        }

        await db.SaveChangesAsync(cancellationToken);
        return inserted;
    }

    internal static Slot ToSlot(SeedSlot s, DateOnly loadDate)
    {
        var time = TimeOnly.ParseExact(s.StartTimeUtc, "HH:mm", CultureInfo.InvariantCulture);
        var start = DateTime.SpecifyKind(loadDate.AddDays(s.DayOffset).ToDateTime(time), DateTimeKind.Utc);
        return Slot.Create(
            Guid.Parse(s.Id), Guid.Parse(s.PractitionerId), start, s.DurationMinutes, ContractNames<ConsultationMode>.Parse(s.Mode),
            s.EmergencyReserved, ContractNames<SlotStatus>.Parse(s.Status));
    }

    /// <summary>The seed keeps the SOAP spelling <c>NON_REMBOURSABLE</c>; the REST contract says <c>NOT_REIMBURSABLE</c>.</summary>
    private static MedicineCategory ToCategory(string category) =>
        category == "NON_REMBOURSABLE" ? MedicineCategory.NotReimbursable : ContractNames<MedicineCategory>.Parse(category);
}
