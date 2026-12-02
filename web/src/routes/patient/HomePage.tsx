import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Building2, CalendarPlus, ChevronRight, MessagesSquare, Pill, ShieldCheck, Video } from 'lucide-react';

import { hub, summarizeCoverage } from '@/api/rest/hub';
import { portal, type Appointment, type Practitioner } from '@/api/rest/portal';
import { usePatientId } from '@/auth/AuthContext';
import { InstallBanner } from '@/components/InstallBanner';
import { useVitalsStream } from '@/components/vitals/useVitalsStream';
import { t, tEnum } from '@/i18n';

/**
 * Patient home, designed for the phone first: how am I doing right now, and what comes next. The one bold element
 * is the bedside-monitor card carrying the patient's own live pulse (« nabd » means pulse); the rest stays quiet.
 */
export function HomePage() {
  const patientId = usePatientId();
  const patient = useQuery({ queryKey: ['portal', 'patient', patientId], queryFn: () => portal.getPatient(patientId) });
  const givenName = patient.data?.value.givenName;
  const today = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

  return (
    <div className="mx-auto max-w-2xl">
      <InstallBanner />
      <header className="mb-6">
        <p className="text-sm text-ink-soft first-letter:uppercase">{today}</p>
        <h1 className="mt-1 text-xl leading-tight sm:text-2xl">
          {givenName ? t('patient.home.greeting', { name: givenName }) : t('patient.home.greetingAnonymous')}
        </h1>
      </header>

      <PulseCard key={patientId} patientId={patientId} />
      <NextAppointment patientId={patientId} />

      <div className="mt-4 grid grid-cols-2 gap-3">
        <PrescriptionsTile patientId={patientId} />
        <CoverageTile patientId={patientId} />
      </div>

      <Link
        to="/patient/assistant"
        className="mt-3 flex items-center gap-4 rounded-xl border border-line bg-surface px-4 py-4 hover:border-line-strong"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-blouse-wash text-blouse">
          <MessagesSquare className="size-5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{t('patient.home.assistant')}</span>
          <span className="block text-sm text-ink-soft">{t('patient.home.assistantLead')}</span>
        </span>
        <ChevronRight className="size-5 text-ink-soft" aria-hidden />
      </Link>
    </div>
  );
}

// --- Live pulse --------------------------------------------------------------------------------------------------

const TRACE_POINTS = 48;

function PulseCard({ patientId }: { patientId: string }) {
  const stream = useVitalsStream(patientId);
  const { latest } = stream;
  const heartRate = latest.HEART_RATE?.value;
  const [, values] = stream.buffer.series('HEART_RATE');
  const recent = values.slice(-TRACE_POINTS);

  return (
    <section aria-labelledby="pulse-title" className="overflow-hidden rounded-2xl bg-monitor text-monitor-text">
      <div className="flex items-start justify-between px-5 pt-5">
        <h2 id="pulse-title" className="text-sm font-medium text-white/80">
          {t('patient.home.pulseTitle')}
        </h2>
        <p className="flex items-center gap-2 text-xs" aria-live="polite">
          {heartRate !== undefined ? (
            <>
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-trace-hr opacity-60 motion-reduce:animate-none" />
                <span className="relative inline-flex size-2 rounded-full bg-trace-hr" />
              </span>
              {t('patient.home.live')}
            </>
          ) : (
            t('patient.home.connecting')
          )}
        </p>
      </div>

      {heartRate !== undefined ? (
        <>
          <div className="flex items-end gap-3 px-5 pt-2">
            <p className="font-display text-[4.5rem] leading-none font-semibold text-trace-hr tabular-nums">
              {Math.round(heartRate)}
            </p>
            <p className="pb-2 text-sm">{t('patient.home.pulseUnit')}</p>
          </div>
          <Trace values={recent} />
          <dl className="grid grid-cols-2 gap-px border-t border-monitor-grid bg-monitor-grid sm:grid-cols-4">
            <Reading label={t('patient.home.spo2')} value={latest.SPO2?.value} unit="%" color="text-trace-spo2" />
            <Reading
              label={t('patient.home.bloodPressure')}
              value={latest.SYSTOLIC_BP?.value}
              second={latest.DIASTOLIC_BP?.value}
              unit="mmHg"
              color="text-trace-bp"
            />
            <Reading label={t('patient.home.temperature')} value={latest.TEMPERATURE?.value} digits={1} unit="°C" color="text-trace-temp" />
            <Reading label={t('patient.home.respiration')} value={latest.RESPIRATORY_RATE?.value} unit="/min" color="text-trace-rr" />
          </dl>
          <p className="px-5 py-3 text-xs text-white/60">{t('patient.home.followed')}</p>
        </>
      ) : (
        <div className="flex items-center gap-4 px-5 pt-3 pb-5">
          <img src="/images/bp-monitor.webp" alt="" className="size-20 shrink-0 rounded-lg bg-white object-cover" />
          <div>
            <p className="font-semibold text-white">{t('patient.home.waitingTitle')}</p>
            <p className="mt-1 text-sm">{t('patient.home.waitingDetail')}</p>
          </div>
        </div>
      )}
    </section>
  );
}

function Trace({ values }: { values: readonly number[] }) {
  if (values.length < 2) return <div className="h-20" />;
  const min = Math.min(...values) - 3;
  const max = Math.max(...values) + 3;
  const points = values
    .map((value, index) => {
      const x = (index / (TRACE_POINTS - 1)) * 600;
      const y = 76 - ((value - min) / (max - min || 1)) * 64;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg viewBox="0 0 600 80" preserveAspectRatio="none" aria-hidden className="mt-2 block h-20 w-full text-trace-hr">
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Reading(props: { label: string; value?: number; second?: number; unit: string; color: string; digits?: number }) {
  const format = (value: number) => value.toFixed(props.digits ?? 0);
  return (
    <div className="bg-monitor px-5 py-3">
      <dt className="text-xs">{props.label}</dt>
      <dd className={`mt-0.5 font-display text-lg font-semibold tabular-nums ${props.color}`}>
        {props.value === undefined ? '—' : format(props.value)}
        {props.second !== undefined ? `/${format(props.second)}` : null}
        <span className="ml-1 font-sans text-xs font-normal text-monitor-text">{props.unit}</span>
      </dd>
    </div>
  );
}

// --- Next appointment -------------------------------------------------------------------------------------------

function nextOf(items: readonly Appointment[]): Appointment | undefined {
  const now = Date.now();
  return items
    .filter((item) => item.status === 'BOOKED' && Date.parse(item.start) > now)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];
}

const practitionerName = (practitioner?: Practitioner) =>
  practitioner ? [practitioner.title, practitioner.givenName, practitioner.familyName].filter(Boolean).join(' ') : '';

function NextAppointment({ patientId }: { patientId: string }) {
  const appointments = useQuery({ queryKey: ['portal', 'appointments', patientId, 'next'], queryFn: () => portal.listAppointments(patientId) });
  const practitioners = useQuery({ queryKey: ['portal', 'practitioners'], queryFn: () => portal.listPractitioners(), staleTime: 300_000 });
  const next = appointments.data ? nextOf(appointments.data.items) : undefined;
  const practitioner = practitioners.data?.find((candidate) => candidate.id === next?.practitionerId);
  const start = next ? new Date(next.start) : undefined;
  const ModeIcon = next?.mode === 'TELECONSULTATION' ? Video : Building2;

  return (
    <section aria-labelledby="next-title" className="mt-4 rounded-2xl border border-line bg-surface">
      <h2 id="next-title" className="px-5 pt-4 text-sm font-medium text-ink-soft">
        {t('patient.home.nextAppointment')}
      </h2>
      {next && start ? (
        <Link to="/patient/rendez-vous" className="flex items-center gap-4 px-5 pt-3 pb-4">
          <span className="grid w-16 shrink-0 place-items-center rounded-xl bg-ink py-2 text-white">
            <span className="text-xs capitalize">{new Intl.DateTimeFormat('fr-FR', { month: 'short' }).format(start)}</span>
            <span className="font-display text-2xl leading-none font-semibold">{start.getDate()}</span>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold first-letter:uppercase">
              {new Intl.DateTimeFormat('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit' }).format(start)}
            </span>
            {practitioner ? <span className="block truncate text-sm">{t('patient.home.with', { name: practitionerName(practitioner) })}</span> : null}
            <span className="mt-1 flex items-center gap-1.5 text-sm text-ink-soft">
              <ModeIcon className="size-4" aria-hidden />
              {tEnum('enums.mode', next.mode)}
            </span>
          </span>
          <ChevronRight className="size-5 text-ink-soft" aria-hidden />
        </Link>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-2 pb-4">
          <p className="text-sm">{appointments.isPending ? t('app.loading') : t('patient.home.noAppointment')}</p>
          <Link
            to="/patient/rendez-vous"
            className="inline-flex items-center gap-2 rounded-(--radius-control) bg-blouse px-3 py-2 text-sm font-medium text-white hover:bg-blouse-deep"
          >
            <CalendarPlus className="size-4" aria-hidden />
            {t('patient.home.book')}
          </Link>
        </div>
      )}
    </section>
  );
}

// --- Tiles ------------------------------------------------------------------------------------------------------

function Tile(props: { to: '/patient/ordonnances' | '/patient/couverture'; icon: typeof Pill; title: string; status: string; tone?: 'ok' | 'alert' }) {
  const Icon = props.icon;
  const tone = props.tone === 'ok' ? 'text-ok' : props.tone === 'alert' ? 'text-news-3' : 'text-ink-soft';
  return (
    <Link to={props.to} className="rounded-2xl border border-line bg-surface px-4 py-4 hover:border-line-strong">
      <Icon className="size-5 text-blouse" aria-hidden />
      <span className="mt-3 block font-semibold">{props.title}</span>
      <span className={`mt-0.5 block text-sm ${tone}`}>{props.status}</span>
    </Link>
  );
}

function PrescriptionsTile({ patientId }: { patientId: string }) {
  const prescriptions = useQuery({ queryKey: ['portal', 'prescriptions', patientId], queryFn: () => portal.listPrescriptions(patientId) });
  const active = prescriptions.data?.filter((prescription) => prescription.status === 'ACTIVE').length;
  const status =
    active === undefined ? t('app.loading') : active > 0 ? t('patient.home.activePrescriptions', { count: active }) : t('patient.home.noActivePrescription');
  return <Tile to="/patient/ordonnances" icon={Pill} title={t('patient.home.prescriptions')} status={status} />;
}

function CoverageTile({ patientId }: { patientId: string }) {
  const coverage = useQuery({
    queryKey: ['hub', 'coverage', patientId, 'CONSULTATION'],
    queryFn: async () => summarizeCoverage(await hub.checkCoverage(patientId, 'CONSULTATION')),
  });
  const inforce = coverage.data?.inforce;
  const [status, tone] = coverage.isPending
    ? [t('app.loading'), undefined]
    : inforce === true
      ? [t('patient.home.rightsOpen'), 'ok' as const]
      : inforce === false
        ? [t('patient.home.rightsClosed'), 'alert' as const]
        : [t('patient.home.rightsUnknown'), undefined];
  return <Tile to="/patient/couverture" icon={ShieldCheck} title={t('patient.home.coverage')} status={status} tone={tone} />;
}
