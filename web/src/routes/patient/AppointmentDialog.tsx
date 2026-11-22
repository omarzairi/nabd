import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type SyntheticEvent } from 'react';
import { toast } from 'sonner';

import { newIdempotencyKey } from '@/api/rest/http';
import { portal, type Appointment, type ConsultationMode, type Practitioner } from '@/api/rest/portal';
import { ErrorNotice } from '@/components/ErrorNotice';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Select, Textarea } from '@/components/ui/form';
import { Spinner } from '@/components/ui/layout';
import { formatSlot, t, tEnum } from '@/i18n';
import { cn } from '@/lib/cn';

const HORIZON_DAYS = 21;

export const practitionerName = (practitioner: Practitioner | undefined): string =>
  practitioner ? [practitioner.title, practitioner.givenName, practitioner.familyName].filter(Boolean).join(' ') : '—';

interface AppointmentDialogProps {
  patientId: string;
  practitioners: Practitioner[];
  /** When set, the dialog moves this appointment to another slot instead of booking a new one. */
  rescheduling?: Appointment;
  onClose: () => void;
}

/**
 * Booking / rescheduling form.
 *  - Booking sends an `Idempotency-Key` that stays the same while the request is the same: a retry after a
 *    timeout or a double click can never create two appointments.
 *  - Rescheduling reads the appointment's current ETag first and sends it as `If-Match`.
 */
export function AppointmentDialog({ patientId, practitioners, rescheduling, onClose }: AppointmentDialogProps) {
  const queryClient = useQueryClient();
  const idempotency = useRef({ signature: '', key: '' });
  const [practitionerId, setPractitionerId] = useState(rescheduling?.practitionerId ?? practitioners[0]?.id ?? '');
  const [slotId, setSlotId] = useState('');
  const [reason, setReason] = useState(rescheduling?.reason ?? '');
  const [reasonMissing, setReasonMissing] = useState(false);

  const practitioner = practitioners.find((candidate) => candidate.id === practitionerId);

  const slots = useQuery({
    queryKey: ['portal', 'slots', practitionerId],
    enabled: practitionerId !== '',
    queryFn: () => {
      const from = new Date();
      const to = new Date(from.getTime() + HORIZON_DAYS * 86_400_000);
      return portal.listFreeSlots(practitionerId, from, to);
    },
  });
  const bookable = (slots.data ?? []).filter((slot) => !slot.emergencyReserved);
  const selected = bookable.find((slot) => slot.id === slotId);

  const mutation = useMutation({
    mutationFn: async (mode: ConsultationMode) => {
      const body = { slotId, reason: reason.trim(), mode };
      if (rescheduling) {
        const current = await portal.getAppointment(rescheduling.id);
        return portal.rescheduleAppointment(rescheduling.id, body, current.etag);
      }
      // One key per intent: retrying the same request reuses it, changing the slot or the reason renews it.
      const signature = JSON.stringify(body);
      if (idempotency.current.signature !== signature) {
        idempotency.current = { signature, key: newIdempotencyKey() };
      }
      return portal.bookAppointment(patientId, body, idempotency.current.key);
    },
    onSuccess: async (appointment) => {
      toast.success(
        t(rescheduling ? 'patient.appointments.rescheduled' : 'patient.appointments.booked', { date: formatSlot(appointment.start) }),
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['portal', 'appointments', patientId] }),
        queryClient.invalidateQueries({ queryKey: ['portal', 'slots'] }),
      ]);
      onClose();
    },
    onError: () => {
      // The slot may just have been taken by someone else: show what is still free.
      void slots.refetch();
    },
  });

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (reason.trim() === '') {
      setReasonMissing(true);
      return;
    }
    if (selected) mutation.mutate(selected.mode);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t(rescheduling ? 'patient.appointments.rescheduleTitle' : 'patient.appointments.bookTitle')}
      description={rescheduling ? t('patient.appointments.rescheduleLead', { date: formatSlot(rescheduling.start) }) : undefined}
    >
      <form onSubmit={submit} noValidate className="grid gap-5">
        <Field label={t('patient.appointments.practitioner')}>
          {(ids) => (
            <Select
              value={practitionerId}
              disabled={Boolean(rescheduling)}
              onChange={(event) => {
                setPractitionerId(event.target.value);
                setSlotId('');
              }}
              {...ids}
            >
              {practitioners.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {practitionerName(candidate)} — {tEnum('enums.specialty', candidate.specialty)}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <fieldset>
          <legend className="text-xs font-medium">{t('patient.appointments.slot')}</legend>
          {slots.isPending && practitionerId ? <Spinner className="mt-2" /> : null}
          {slots.isError ? <ErrorNotice className="mt-2" error={slots.error} onRetry={() => void slots.refetch()} /> : null}
          {slots.isSuccess && bookable.length === 0 ? (
            <p className="mt-2 text-sm text-ink-soft">
              {t('patient.appointments.noSlot', { name: practitionerName(practitioner), days: HORIZON_DAYS })}
            </p>
          ) : null}
          <div className="mt-2 grid max-h-56 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
            {bookable.map((slot) => (
              <label
                key={slot.id}
                className={cn(
                  'flex cursor-pointer items-start gap-2 rounded-(--radius-control) border px-3 py-2 text-sm has-focus-visible:outline-2 has-focus-visible:outline-blouse',
                  slot.id === slotId ? 'border-blouse bg-blouse-wash' : 'border-line hover:border-line-strong',
                )}
              >
                <input type="radio" name="slot" value={slot.id} checked={slot.id === slotId} onChange={() => setSlotId(slot.id)} className="mt-1 accent-blouse" />
                <span>
                  <span className="block first-letter:uppercase">{formatSlot(slot.start)}</span>
                  <span className="text-xs text-ink-soft">{tEnum('enums.mode', slot.mode)}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <Field label={t('patient.appointments.reason')} error={reasonMissing ? t('patient.appointments.reasonRequired') : undefined}>
          {(ids) => (
            <Textarea
              value={reason}
              maxLength={500}
              onChange={(event) => {
                setReason(event.target.value);
                setReasonMissing(false);
              }}
              {...ids}
            />
          )}
        </Field>

        {mutation.isError ? <ErrorNotice error={mutation.error} /> : null}

        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="ghost" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button type="submit" disabled={!selected || mutation.isPending}>
            {t(rescheduling ? 'patient.appointments.rescheduleConfirm' : 'patient.appointments.bookConfirm')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
