using PatientPortal.Domain.Common;
using PatientPortal.Domain.Events;
using PatientPortal.Domain.Scheduling;

namespace PatientPortal.Tests.Domain;

public sealed class AppointmentLifecycleTests
{
    private static readonly DateTime Now = new(2026, 11, 17, 10, 0, 0, DateTimeKind.Utc);
    private static readonly Guid PatientId = Guid.Parse("0190a000-0000-7000-8000-000000000001");
    private static readonly Guid PractitionerId = Guid.Parse("0190a000-0000-7000-8001-000000000001");

    private static Slot FreeSlot(DateTime start, ConsultationMode mode = ConsultationMode.InPerson, bool emergencyReserved = false) =>
        Slot.Create(Guid.CreateVersion7(), PractitionerId, start, 30, mode, emergencyReserved);

    [Fact]
    public void Booking_a_free_slot_books_it_and_raises_appointment_booked_as_a_root_event()
    {
        var slot = FreeSlot(Now.AddDays(1));
        var eventId = Guid.CreateVersion7();

        var appointment = Appointment.BookRoutine(Guid.CreateVersion7(), eventId, PatientId, slot, "Suivi", mode: null, Now);

        Assert.Equal(SlotStatus.Booked, slot.Status);
        Assert.Equal(AppointmentStatus.Booked, appointment.Status);
        Assert.Equal(AppointmentType.Routine, appointment.Type);
        Assert.Equal(ConsultationMode.InPerson, appointment.Mode);
        Assert.Equal(slot.Start, appointment.Start);
        Assert.Equal(slot.End, appointment.End);
        Assert.Equal(1, appointment.Version);
        var booked = Assert.IsType<AppointmentBooked>(Assert.Single(appointment.DomainEvents));
        Assert.Equal(eventId, booked.EventId);
        Assert.Equal(eventId, booked.CorrelationId); // root event: correlationid = ce_id (AsyncAPI)
        Assert.Equal(eventId, appointment.CorrelationId);
    }

    [Theory]
    [InlineData(SlotStatus.Booked)]
    [InlineData(SlotStatus.Blocked)]
    public void Booking_a_slot_that_is_not_free_is_refused(SlotStatus status)
    {
        var slot = Slot.Create(Guid.CreateVersion7(), PractitionerId, Now.AddDays(1), 30, ConsultationMode.InPerson, false, status);

        var error = Assert.Throws<BusinessRuleException>(() =>
            Appointment.BookRoutine(Guid.CreateVersion7(), Guid.CreateVersion7(), PatientId, slot, "Suivi", null, Now));

        Assert.Equal(DomainErrorCodes.SlotUnavailable, error.Code);
    }

    [Fact]
    public void Emergency_reserved_slots_are_not_bookable_as_routine()
    {
        var slot = FreeSlot(Now.AddHours(1), ConsultationMode.Teleconsultation, emergencyReserved: true);

        var error = Assert.Throws<BusinessRuleException>(() =>
            Appointment.BookRoutine(Guid.CreateVersion7(), Guid.CreateVersion7(), PatientId, slot, "Suivi", null, Now));

        Assert.Equal(DomainErrorCodes.SlotUnavailable, error.Code);
        Assert.Equal(SlotStatus.Free, slot.Status);
    }

    [Fact]
    public void Past_slots_are_not_bookable()
    {
        var slot = FreeSlot(Now.AddMinutes(-30));

        var error = Assert.Throws<BusinessRuleException>(() =>
            Appointment.BookRoutine(Guid.CreateVersion7(), Guid.CreateVersion7(), PatientId, slot, "Suivi", null, Now));

        Assert.Equal(DomainErrorCodes.SlotUnavailable, error.Code);
    }

    [Fact]
    public void Requested_mode_must_match_the_slot_mode()
    {
        var slot = FreeSlot(Now.AddDays(1), ConsultationMode.InPerson);

        var error = Assert.Throws<BusinessRuleException>(() =>
            Appointment.BookRoutine(Guid.CreateVersion7(), Guid.CreateVersion7(), PatientId, slot, "Suivi", ConsultationMode.Teleconsultation, Now));

        Assert.Equal(DomainErrorCodes.SlotModeMismatch, error.Code);
        Assert.Equal(SlotStatus.Free, slot.Status);
    }

    [Fact]
    public void Emergency_booking_may_take_a_reserved_slot_and_correlates_with_the_alert()
    {
        var slot = FreeSlot(Now.AddMinutes(30), ConsultationMode.Teleconsultation, emergencyReserved: true);
        var alertId = Guid.CreateVersion7();
        var interventionId = Guid.CreateVersion7();

        var appointment = Appointment.BookEmergency(Guid.CreateVersion7(), Guid.CreateVersion7(), PatientId, slot, "Tachycardie", alertId, interventionId, Now);

        Assert.Equal(AppointmentType.Emergency, appointment.Type);
        Assert.Equal(alertId, appointment.AlertId);
        Assert.Equal(interventionId, appointment.InterventionId);
        var booked = Assert.IsType<AppointmentBooked>(Assert.Single(appointment.DomainEvents));
        Assert.Equal(alertId, booked.CorrelationId); // alert chain: correlationid = alertId
        Assert.Equal(AppointmentType.Emergency, booked.Type);
    }

    [Fact]
    public void On_the_fly_emergency_slot_starts_at_the_next_minute_and_lasts_fifteen_minutes()
    {
        var now = new DateTime(2026, 11, 17, 10, 21, 7, DateTimeKind.Utc);

        var slot = Slot.CreateEmergencyOnTheFly(Guid.CreateVersion7(), PractitionerId, ConsultationMode.Teleconsultation, now);

        Assert.Equal(new DateTime(2026, 11, 17, 10, 22, 0, DateTimeKind.Utc), slot.Start);
        Assert.Equal(slot.Start.AddMinutes(15), slot.End);
        Assert.True(slot.EmergencyReserved);
        Assert.Equal(SlotStatus.Free, slot.Status);
    }

    [Fact]
    public void Cancelling_frees_the_slot_and_copies_the_booking_correlation()
    {
        var slot = FreeSlot(Now.AddDays(1));
        var bookingEventId = Guid.CreateVersion7();
        var appointment = Appointment.BookRoutine(Guid.CreateVersion7(), bookingEventId, PatientId, slot, "Suivi", null, Now);
        appointment.ClearDomainEvents();

        var changed = appointment.Cancel(slot, "Empêchement", "ahmed.bensalah", Guid.CreateVersion7(), Now.AddHours(1));

        Assert.True(changed);
        Assert.Equal(AppointmentStatus.Cancelled, appointment.Status);
        Assert.Equal(Now.AddHours(1), appointment.CancelledAt);
        Assert.Equal("Empêchement", appointment.CancellationReason);
        Assert.Equal(SlotStatus.Free, slot.Status);
        var cancelled = Assert.IsType<AppointmentCancelled>(Assert.Single(appointment.DomainEvents));
        Assert.Equal(bookingEventId, cancelled.CorrelationId); // derived event copies the origin correlationid
        Assert.Equal("ahmed.bensalah", cancelled.CancelledBy);
    }

    [Fact]
    public void Cancelling_twice_is_idempotent_and_raises_no_second_event()
    {
        var slot = FreeSlot(Now.AddDays(1));
        var appointment = Appointment.BookRoutine(Guid.CreateVersion7(), Guid.CreateVersion7(), PatientId, slot, "Suivi", null, Now);
        appointment.Cancel(slot, null, "dr.belhadj", Guid.CreateVersion7(), Now);
        appointment.ClearDomainEvents();
        var version = appointment.Version;

        var changed = appointment.Cancel(slot, null, "dr.belhadj", Guid.CreateVersion7(), Now.AddMinutes(5));

        Assert.False(changed);
        Assert.Empty(appointment.DomainEvents);
        Assert.Equal(version, appointment.Version);
    }

    [Fact]
    public void A_completed_appointment_cannot_be_cancelled_nor_modified()
    {
        var slot = Slot.Create(Guid.CreateVersion7(), PractitionerId, Now.AddDays(-14), 30, ConsultationMode.InPerson, false, SlotStatus.Booked);
        var appointment = Appointment.Restore(Guid.CreateVersion7(), PatientId, slot, AppointmentStatus.Completed, AppointmentType.Routine, "Suivi", Now.AddDays(-20));
        var other = FreeSlot(Now.AddDays(2));

        var cancel = Assert.Throws<BusinessRuleException>(() => appointment.Cancel(slot, null, "x", Guid.CreateVersion7(), Now));
        var modify = Assert.Throws<BusinessRuleException>(() => appointment.Reschedule(slot, other, "Suivi", ConsultationMode.InPerson, "x", Guid.CreateVersion7(), Now));

        Assert.Equal(DomainErrorCodes.AppointmentNotCancellable, cancel.Code);
        Assert.Equal(DomainErrorCodes.AppointmentNotModifiable, modify.Code);
    }

    [Fact]
    public void Rescheduling_moves_to_the_new_slot_and_frees_the_old_one()
    {
        var oldSlot = FreeSlot(Now.AddDays(1));
        var newSlot = FreeSlot(Now.AddDays(2), ConsultationMode.Teleconsultation);
        var bookingEventId = Guid.CreateVersion7();
        var appointment = Appointment.BookRoutine(Guid.CreateVersion7(), bookingEventId, PatientId, oldSlot, "Suivi", null, Now);
        appointment.ClearDomainEvents();
        var eventId = Guid.CreateVersion7();

        appointment.Reschedule(oldSlot, newSlot, "Contrôle", ConsultationMode.Teleconsultation, "dr.belhadj", eventId, Now.AddMinutes(1));

        Assert.Equal(SlotStatus.Free, oldSlot.Status);
        Assert.Equal(SlotStatus.Booked, newSlot.Status);
        Assert.Equal(newSlot.Id, appointment.SlotId);
        Assert.Equal(newSlot.Start, appointment.Start);
        Assert.Equal("Contrôle", appointment.Reason);
        Assert.Equal(ConsultationMode.Teleconsultation, appointment.Mode);
        Assert.Equal(2, appointment.Version);
        Assert.Equal(Now.AddMinutes(1), appointment.UpdatedAt);

        // R20: a move is a fact other services project (tn.nabd.portal.appointment.rescheduled.v1).
        var moved = Assert.IsType<AppointmentRescheduled>(Assert.Single(appointment.DomainEvents));
        Assert.Equal(eventId, moved.EventId);
        Assert.Equal(bookingEventId, moved.CorrelationId); // derived event keeps the booking chain
        Assert.Equal(newSlot.Id, moved.SlotId);
        Assert.Equal(oldSlot.Id, moved.PreviousSlotId);
        Assert.Equal(newSlot.Start, moved.Start);
        Assert.Equal(oldSlot.Start, moved.PreviousStart);
        Assert.Equal(oldSlot.End, moved.PreviousEnd);
        Assert.Equal(PractitionerId, moved.PreviousPractitionerId);
        Assert.Equal(ConsultationMode.Teleconsultation, moved.Mode);
        Assert.Equal("dr.belhadj", moved.RescheduledBy);
        Assert.Equal(Now.AddMinutes(1), moved.OccurredAt);
    }

    [Fact]
    public void Rescheduling_on_the_same_slot_only_updates_the_reason()
    {
        var slot = FreeSlot(Now.AddDays(1));
        var appointment = Appointment.BookRoutine(Guid.CreateVersion7(), Guid.CreateVersion7(), PatientId, slot, "Suivi", null, Now);
        appointment.ClearDomainEvents();

        appointment.Reschedule(slot, slot, "Nouveau motif", ConsultationMode.InPerson, "x", Guid.CreateVersion7(), Now);

        Assert.Equal(SlotStatus.Booked, slot.Status);
        Assert.Equal("Nouveau motif", appointment.Reason);
        Assert.Empty(appointment.DomainEvents); // no move, no event
    }

    [Fact]
    public void Rescheduling_to_a_taken_slot_is_refused_and_keeps_the_old_slot()
    {
        var oldSlot = FreeSlot(Now.AddDays(1));
        var taken = Slot.Create(Guid.CreateVersion7(), PractitionerId, Now.AddDays(2), 30, ConsultationMode.InPerson, false, SlotStatus.Booked);
        var appointment = Appointment.BookRoutine(Guid.CreateVersion7(), Guid.CreateVersion7(), PatientId, oldSlot, "Suivi", null, Now);

        var error = Assert.Throws<BusinessRuleException>(() => appointment.Reschedule(oldSlot, taken, "Suivi", ConsultationMode.InPerson, "x", Guid.CreateVersion7(), Now));

        Assert.Equal(DomainErrorCodes.SlotUnavailable, error.Code);
        Assert.Equal(SlotStatus.Booked, oldSlot.Status);
        Assert.Equal(oldSlot.Id, appointment.SlotId);
    }
}
