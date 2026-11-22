import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';

import { AppointmentDialog, practitionerName } from './AppointmentDialog';
import { portal, type Appointment, type Practitioner } from '@/api/rest/portal';
import { usePatientId } from '@/auth/AuthContext';
import { ErrorNotice } from '@/components/ErrorNotice';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/form';
import { Badge, EmptyState, PageHeader, Panel, Spinner } from '@/components/ui/layout';
import { formatSlot, t, tEnum } from '@/i18n';

type DialogState = { kind: 'book' } | { kind: 'reschedule'; appointment: Appointment } | { kind: 'cancel'; appointment: Appointment } | null;

export function AppointmentsPage() {
  const patientId = usePatientId();
  const [dialog, setDialog] = useState<DialogState>(null);

  const practitioners = useQuery({ queryKey: ['portal', 'practitioners'], queryFn: () => portal.listPractitioners(), staleTime: 300_000 });
  const appointments = useInfiniteQuery({
    queryKey: ['portal', 'appointments', patientId],
    queryFn: ({ pageParam }) => portal.listAppointments(patientId, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  const all = appointments.data?.pages.flatMap((page) => page.items) ?? [];
  // Captured once per visit: what counts as "upcoming" should not shift while the page is open.
  const [now] = useState(() => Date.now());
  const upcoming = all
    .filter((appointment) => appointment.status === 'BOOKED' && new Date(appointment.end).getTime() >= now)
    .sort((a, b) => a.start.localeCompare(b.start));
  const past = all.filter((appointment) => !upcoming.includes(appointment)).sort((a, b) => b.start.localeCompare(a.start));
  const byId = new Map((practitioners.data ?? []).map((practitioner) => [practitioner.id, practitioner]));

  return (
    <>
      <PageHeader
        title={t('patient.appointments.title')}
        lead={t('patient.appointments.lead')}
        actions={
          <Button onClick={() => setDialog({ kind: 'book' })} disabled={!practitioners.data?.length}>
            <CalendarPlus aria-hidden />
            {t('patient.appointments.book')}
          </Button>
        }
      />

      {practitioners.isError ? <ErrorNotice className="mb-6" error={practitioners.error} onRetry={() => void practitioners.refetch()} /> : null}
      {appointments.isPending ? <Spinner /> : null}
      {appointments.isError ? <ErrorNotice error={appointments.error} onRetry={() => void appointments.refetch()} /> : null}

      {appointments.isSuccess ? (
        <div className="grid gap-8">
          <Panel title={t('patient.appointments.upcoming')} flush>
            {upcoming.length === 0 ? (
              <div className="p-5">
                <EmptyState title={t('patient.appointments.noneUpcoming')}>{t('patient.appointments.noneUpcomingHint')}</EmptyState>
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {upcoming.map((appointment) => (
                  <AppointmentRow key={appointment.id} appointment={appointment} practitioner={byId.get(appointment.practitionerId)}>
                    {appointment.type === 'ROUTINE' ? (
                      <>
                        <Button variant="secondary" size="sm" onClick={() => setDialog({ kind: 'reschedule', appointment })}>
                          {t('patient.appointments.reschedule')}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setDialog({ kind: 'cancel', appointment })}>
                          {t('patient.appointments.cancel')}
                        </Button>
                      </>
                    ) : null}
                  </AppointmentRow>
                ))}
              </ul>
            )}
          </Panel>

          {past.length > 0 ? (
            <Panel title={t('patient.appointments.history')} flush>
              <ul className="divide-y divide-line">
                {past.map((appointment) => (
                  <AppointmentRow key={appointment.id} appointment={appointment} practitioner={byId.get(appointment.practitionerId)} />
                ))}
              </ul>
            </Panel>
          ) : null}

          {appointments.hasNextPage ? (
            <div>
              <Button variant="secondary" disabled={appointments.isFetchingNextPage} onClick={() => void appointments.fetchNextPage()}>
                {t('app.loadMore')}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {dialog?.kind === 'book' || dialog?.kind === 'reschedule' ? (
        <AppointmentDialog
          patientId={patientId}
          practitioners={practitioners.data ?? []}
          rescheduling={dialog.kind === 'reschedule' ? dialog.appointment : undefined}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'cancel' ? <CancelDialog patientId={patientId} appointment={dialog.appointment} onClose={() => setDialog(null)} /> : null}
    </>
  );
}

function AppointmentRow({
  appointment,
  practitioner,
  children,
}: {
  appointment: Appointment;
  practitioner: Practitioner | undefined;
  children?: ReactNode;
}) {
  const tone = appointment.status === 'BOOKED' ? 'info' : appointment.status === 'CANCELLED' ? 'neutral' : 'ok';
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4">
      <div className="min-w-0">
        <p className="font-medium first-letter:uppercase">{formatSlot(appointment.start)}</p>
        <p className="text-sm text-ink-soft">
          {practitionerName(practitioner)}
          {practitioner ? `, ${tEnum('enums.specialty', practitioner.specialty).toLowerCase()}` : ''} — {tEnum('enums.mode', appointment.mode)}
        </p>
        {appointment.reason ? <p className="mt-1 text-sm">{appointment.reason}</p> : null}
        {appointment.cancellationReason ? (
          <p className="mt-1 text-sm text-ink-soft">{t('patient.appointments.cancelledBecause', { reason: appointment.cancellationReason })}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {appointment.type === 'EMERGENCY' ? <Badge tone="danger">{tEnum('enums.appointmentType', appointment.type)}</Badge> : null}
        <Badge tone={tone}>{tEnum('enums.appointmentStatus', appointment.status)}</Badge>
        {children}
      </div>
    </li>
  );
}

function CancelDialog({ patientId, appointment, onClose }: { patientId: string; appointment: Appointment; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const mutation = useMutation({
    mutationFn: () => portal.cancelAppointment(appointment.id, reason.trim() || undefined),
    onSuccess: async () => {
      toast.success(t('patient.appointments.cancelled'));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['portal', 'appointments', patientId] }),
        queryClient.invalidateQueries({ queryKey: ['portal', 'slots'] }),
      ]);
      onClose();
    },
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('patient.appointments.cancelTitle')}
      description={t('patient.appointments.cancelLead', { date: formatSlot(appointment.start) })}
    >
      <div className="grid gap-5">
        <Field label={t('patient.appointments.cancelReason')}>
          {(ids) => <Textarea value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} {...ids} />}
        </Field>
        {mutation.isError ? <ErrorNotice error={mutation.error} /> : null}
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="ghost" onClick={onClose}>
            {t('patient.appointments.keep')}
          </Button>
          <Button variant="danger" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
            {t('patient.appointments.cancelConfirm')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
