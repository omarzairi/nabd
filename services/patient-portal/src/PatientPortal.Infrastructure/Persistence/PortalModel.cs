using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;
using PatientPortal.Domain.Emergency;
using PatientPortal.Domain.Patients;
using PatientPortal.Domain.Practitioners;
using PatientPortal.Domain.Prescriptions;
using PatientPortal.Domain.Scheduling;
using PatientPortal.Infrastructure.Idempotency;
using PatientPortal.Infrastructure.Outbox;
using PatientPortal.Infrastructure.Serialization;

namespace PatientPortal.Infrastructure.Persistence;

/// <summary>Relational mapping shared by PostgreSQL (production, migrations) and SQLite (tests).</summary>
internal static class PortalModel
{
    /// <summary>Name of the partial unique index that forbids two active appointments on one slot.</summary>
    public const string ActiveSlotIndex = "ux_appointments_active_slot";

    public static void ConfigureConventions(ModelConfigurationBuilder builder)
    {
        // Every timestamp is UTC (timestamptz on PostgreSQL, sortable ISO text on SQLite).
        builder.Properties<DateTime>().HaveConversion<UtcDateTimeConverter>();
        builder.Properties<DateTime?>().HaveConversion<UtcDateTimeConverter>();

        // Enums are stored with their contract spelling (IN_PERSON, BOOKED…): readable and stable.
        Enum<Sex>(builder);
        Enum<ClinicalService>(builder);
        Enum<Specialty>(builder);
        Enum<PractitionerRole>(builder);
        Enum<SlotStatus>(builder);
        Enum<ConsultationMode>(builder);
        Enum<AppointmentStatus>(builder);
        Enum<AppointmentType>(builder);
        Enum<PrescriptionStatus>(builder);
        Enum<MedicineCategory>(builder);
        Enum<DispatchPriority>(builder);
        Enum<DispatchStatus>(builder);
        Enum<AmbulanceStatus>(builder);
    }

    public static void Configure(ModelBuilder model)
    {
        model.Entity<Patient>(e =>
        {
            e.ToTable("patients");
            e.HasKey(p => p.Id);
            e.Property(p => p.Id).ValueGeneratedNever();
            e.Property(p => p.CnamIdentifier).HasMaxLength(10);
            e.HasIndex(p => p.CnamIdentifier).IsUnique();
            e.Property(p => p.GivenName).HasMaxLength(100);
            e.Property(p => p.FamilyName).HasMaxLength(100);
            e.Property(p => p.Phone).HasMaxLength(16);
            e.Property(p => p.Email).HasMaxLength(254);
            e.Property(p => p.AddressLine).HasMaxLength(200);
            e.Property(p => p.AddressCity).HasMaxLength(100);
            e.Property(p => p.AddressPostalCode).HasMaxLength(4);
            e.Property(p => p.AddressGovernorate).HasMaxLength(100);
            e.Property(p => p.EmergencyContactName).HasMaxLength(150);
            e.Property(p => p.EmergencyContactRelationship).HasMaxLength(50);
            e.Property(p => p.EmergencyContactPhone).HasMaxLength(16);
            e.Property(p => p.PreferredLanguage).HasMaxLength(2);
            e.Property(p => p.Version).IsConcurrencyToken();
            e.Ignore(p => p.Contact);
            e.Ignore(p => p.DomainEvents);
        });

        model.Entity<Practitioner>(e =>
        {
            e.ToTable("practitioners");
            e.HasKey(p => p.Id);
            e.Property(p => p.Id).ValueGeneratedNever();
            e.Property(p => p.Title).HasMaxLength(20);
            e.Property(p => p.GivenName).HasMaxLength(100);
            e.Property(p => p.FamilyName).HasMaxLength(100);
            e.Property(p => p.ConventionCode).HasMaxLength(20);
            e.HasIndex(p => p.Specialty);
        });

        model.Entity<Slot>(e =>
        {
            e.ToTable("slots");
            e.HasKey(s => s.Id);
            e.Property(s => s.Id).ValueGeneratedNever();
            e.Property(s => s.Version).IsConcurrencyToken();
            e.HasIndex(s => new { s.PractitionerId, s.Start });
            e.Ignore(s => s.DomainEvents);
        });

        model.Entity<Appointment>(e =>
        {
            e.ToTable("appointments");
            e.HasKey(a => a.Id);
            e.Property(a => a.Id).ValueGeneratedNever();
            e.Property(a => a.Reason).HasMaxLength(500);
            e.Property(a => a.CancellationReason).HasMaxLength(500);
            e.Property(a => a.Version).IsConcurrencyToken();
            e.HasIndex(a => new { a.PatientId, a.Start });

            // Second guard against double booking, enforced by the database itself (both PostgreSQL and SQLite
            // support partial indexes): at most one BOOKED appointment per slot.
            e.HasIndex(a => a.SlotId).IsUnique().HasFilter("status = 'BOOKED'").HasDatabaseName(ActiveSlotIndex);
            e.Ignore(a => a.DomainEvents);
        });

        model.Entity<Prescription>(e =>
        {
            e.ToTable("prescriptions");
            e.HasKey(p => p.Id);
            e.Property(p => p.Id).ValueGeneratedNever();
            e.Property(p => p.PrescriberConventionCode).HasMaxLength(20);
            e.HasIndex(p => new { p.PatientId, p.IssuedAt });
            e.OwnsMany(p => p.Lines, line =>
            {
                line.ToTable("prescription_lines");
                line.WithOwner().HasForeignKey("PrescriptionId");
                line.HasKey("PrescriptionId", nameof(PrescriptionLine.LineNumber));
                line.Property(l => l.LineNumber).ValueGeneratedNever();
                line.Property(l => l.CodePct).HasMaxLength(12);
                line.Property(l => l.AtcCode).HasMaxLength(7);
            });
            e.Navigation(p => p.Lines).HasField("_lines").UsePropertyAccessMode(PropertyAccessMode.Field);
        });

        model.Entity<Ambulance>(e =>
        {
            e.ToTable("ambulances");
            e.HasKey(a => a.Id);
            e.Property(a => a.Id).HasMaxLength(6).ValueGeneratedNever();
            e.Property(a => a.Label).HasMaxLength(100);
            e.Property(a => a.Base).HasMaxLength(100);
            e.Property(a => a.Version).IsConcurrencyToken();
            e.Ignore(a => a.IsAvailable);
            e.Ignore(a => a.DomainEvents);
        });

        model.Entity<AmbulanceDispatch>(e =>
        {
            e.ToTable("ambulance_dispatches");
            e.HasKey(d => d.Id);
            e.Property(d => d.Id).ValueGeneratedNever();
            e.Property(d => d.AmbulanceId).HasMaxLength(6);
            e.Property(d => d.Reason).HasMaxLength(500);
            e.Property(d => d.CancellationReason).HasMaxLength(500);
            e.Property(d => d.PickupLine).HasMaxLength(200);
            e.Property(d => d.PickupCity).HasMaxLength(100);
            e.Property(d => d.PickupPostalCode).HasMaxLength(4);
            e.Property(d => d.PickupGovernorate).HasMaxLength(100);
            e.Property(d => d.Destination).HasMaxLength(200);
            e.Property(d => d.Version).IsConcurrencyToken();
            e.HasIndex(d => d.Status);
            e.Ignore(d => d.PickupAddress);
            e.Ignore(d => d.DomainEvents);
        });

        model.Entity<OutboxMessage>(e =>
        {
            e.ToTable("outbox_messages");
            e.HasKey(m => m.Id);
            e.Property(m => m.Id).ValueGeneratedNever();
            e.Property(m => m.Topic).HasMaxLength(100);
            e.Property(m => m.MessageKey).HasMaxLength(64);
            e.Property(m => m.Type).HasMaxLength(100);
            e.Property(m => m.Source).HasMaxLength(100);
            e.Property(m => m.Subject).HasMaxLength(64);
            e.Property(m => m.ContentType).HasMaxLength(50);
            e.Property(m => m.TraceParent).HasMaxLength(55);
            e.Property(m => m.CorrelationId).HasMaxLength(64);
            e.Property(m => m.LastError).HasMaxLength(1000);
            e.HasIndex(m => m.CreatedAt).HasFilter("published_at IS NULL").HasDatabaseName("ix_outbox_messages_pending");

            // Per-key head-of-line check of the relay (is the head of this patient's queue parked or backing off?).
            e.HasIndex(m => m.MessageKey).HasFilter("published_at IS NULL").HasDatabaseName("ix_outbox_messages_pending_key");
        });

        model.Entity<IdempotencyRecord>(e =>
        {
            e.ToTable("idempotency_records");
            e.HasKey(r => new { r.Scope, r.Key });
            e.Property(r => r.Scope).HasMaxLength(255);
            e.Property(r => r.Key).HasMaxLength(255);
            e.Property(r => r.Fingerprint).HasMaxLength(64);
            e.Property(r => r.ContentType).HasMaxLength(100);
            e.Property(r => r.Location).HasMaxLength(500);
            e.Property(r => r.ETag).HasMaxLength(50);
            e.HasIndex(r => r.ExpiresAt);
        });
    }

    private static void Enum<TEnum>(ModelConfigurationBuilder builder)
        where TEnum : struct, Enum
    {
        builder.Properties<TEnum>().HaveConversion<ContractNamesConverter<TEnum>>().HaveMaxLength(32);
        builder.Properties<TEnum?>().HaveConversion<ContractNamesConverter<TEnum>>().HaveMaxLength(32);
    }
}

/// <summary>Enum ⇄ contract spelling (<c>IN_PERSON</c>).</summary>
internal sealed class ContractNamesConverter<TEnum>() : ValueConverter<TEnum, string>(
    value => ContractNames<TEnum>.ToName(value),
    name => ContractNames<TEnum>.Parse(name))
    where TEnum : struct, Enum;

/// <summary>Forces <see cref="DateTimeKind.Utc"/> both ways (SQLite returns <c>Unspecified</c>; Npgsql demands UTC).</summary>
internal sealed class UtcDateTimeConverter() : ValueConverter<DateTime, DateTime>(
    value => value.Kind == DateTimeKind.Utc ? value : DateTime.SpecifyKind(value, DateTimeKind.Utc),
    value => DateTime.SpecifyKind(value, DateTimeKind.Utc));
