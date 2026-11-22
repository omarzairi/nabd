import { useQuery as useRestQuery } from '@tanstack/react-query';
import { Link, getRouteApi } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import { useQuery } from 'urql';

import { useAlertFeed } from './AlertFeedContext';
import { AiAnomalyBadges } from './AiAnomalyBadges';
import { AlertList } from './AlertList';
import { LiveIndicator } from './AlertsPage';
import { Patient360Query } from '@/api/graphql/documents/patients';
import type { Patient360Query as Patient360Data } from '@/api/graphql/generated/graphql';
import { monitoring, news2View, toApiError, type AlertView } from '@/api/grpc/telemetry';
import { errorFromGraphQL } from '@/api/problem';
import { useAuth } from '@/auth/AuthContext';
import { ErrorNotice } from '@/components/ErrorNotice';
import { Badge, EmptyState, Facts, Panel, Spinner } from '@/components/ui/layout';
import { News2Breakdown } from '@/components/vitals/News2Breakdown';
import { RiskChip } from '@/components/vitals/risk';
import { useVitalsStream } from '@/components/vitals/useVitalsStream';
import { VitalsMonitor } from '@/components/vitals/VitalsMonitor';
import { formatDate, formatDateTime, formatMillimes, formatSlot, t, tEnum } from '@/i18n';

const route = getRouteApi('/soignant/patients/$patientId');
type Patient = NonNullable<Patient360Data['patient']>;

/**
 * 360° view of a patient. Everything except the live signal comes from ONE GraphQL query (profile, latest
 * vitals, NEWS2, alerts, treatment, coverage, interventions, appointments, devices); the monitor is fed by
 * the gRPC-Web stream and the alert list by the SSE subscription.
 */
export function PatientDetailPage() {
  const { patientId } = route.useParams();
  const { claims } = useAuth();
  // Field-level authorization: CNAM identifier and coverage are for physicians only.
  const withSensitive = claims.roles.includes('medecin');
  const [result, refetch] = useQuery({ query: Patient360Query, variables: { id: patientId, withSensitive } });
  const patient = result.data?.patient;

  return (
    <>
      <Link to="/soignant/patients" className="mb-5 inline-flex items-center gap-1.5 text-sm text-blouse underline underline-offset-4 hover:text-blouse-deep">
        <ArrowLeft className="size-4" aria-hidden />
        {t('clinician.patient.back')}
      </Link>

      {result.fetching && !result.data ? <Spinner /> : null}
      {result.error ? (
        <ErrorNotice className="mb-6" error={errorFromGraphQL(result.error)} onRetry={() => refetch({ requestPolicy: 'network-only' })} />
      ) : null}
      {result.data && !patient ? <EmptyState title={t('clinician.patient.notFound')} /> : null}
      {patient ? <PatientView key={patient.id} patient={patient} canSeeCoverage={withSensitive} /> : null}
    </>
  );
}

function PatientView({ patient, canSeeCoverage }: { patient: Patient; canSeeCoverage: boolean }) {
  const feed = useAlertFeed();
  const stream = useVitalsStream(patient.id);

  // NEWS2 follows the live signal: the aggregated window is read over gRPC-Web (unary) every few seconds.
  const vitalsWindow = useRestQuery({
    queryKey: ['telemetry', 'window', patient.id],
    refetchInterval: 5_000,
    retry: false,
    queryFn: async () => {
      try {
        const response = await monitoring.getVitalsWindow({ patientId: patient.id, window: { seconds: 300n, nanos: 0 } });
        return response.news2 ? news2View(response.news2) : null;
      } catch (error) {
        throw toApiError(error);
      }
    },
  });
  const news2 = vitalsWindow.data ? { ...vitalsWindow.data, monitoringFrequency: patient.news2?.monitoringFrequency } : patient.news2;

  const liveAlerts = feed.alerts.filter((alert) => alert.patientId === patient.id);
  const known = new Set(liveAlerts.map((alert) => alert.id));
  const alerts: AlertView[] = [
    ...liveAlerts,
    ...patient.alerts
      .filter((alert) => !known.has(alert.id))
      .map((alert) => ({ ...alert, patientName: patient.fullName, interventionId: alert.intervention?.id })),
  ].sort((a, b) => b.raisedAt.localeCompare(a.raisedAt));

  return (
    <article>
      <header className="mb-8 flex flex-wrap items-end justify-between gap-6 border-b border-line pb-6">
        <div>
          <h1 className="text-xl sm:text-2xl">{patient.fullName}</h1>
          <p className="mt-2 text-base text-ink-soft">
            {t('clinician.patient.identity', {
              age: patient.age,
              sex: tEnum('enums.sex', patient.sex).toLowerCase(),
              birthDate: formatDate(patient.birthDate),
              service: tEnum('enums.service', patient.service),
            })}
          </p>
          <ul className="mt-3 flex flex-wrap gap-2" aria-label={t('clinician.patient.conditions')}>
            {patient.conditions.map((condition) => (
              <li key={condition.icd10Code}>
                <Badge tone={condition.apci ? 'info' : 'neutral'}>
                  <span className="font-mono font-normal">{condition.icd10Code}</span> {condition.label}
                  {condition.apci ? ` — ${t('clinician.patients.apci')}` : ''}
                </Badge>
              </li>
            ))}
          </ul>
        </div>
        <RiskChip risk={news2?.risk ?? patient.riskLevel} score={news2?.total} size="lg" />
      </header>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="grid content-start gap-6">
          <VitalsMonitor stream={stream} />

          <Panel title={t('clinician.news2.title')}>
            {news2 ? <News2Breakdown news2={news2} /> : <p className="text-sm text-ink-soft">{t('clinician.news2.none')}</p>}
          </Panel>

          <Panel title={t('clinician.patient.interventions')} flush>
            {patient.interventions.length === 0 ? (
              <p className="p-5 text-sm text-ink-soft">{t('clinician.patient.noIntervention')}</p>
            ) : (
              <ul className="divide-y divide-line">
                {patient.interventions.map((intervention) => (
                  <li key={intervention.id}>
                    <Link
                      to="/soignant/interventions/$interventionId"
                      params={{ interventionId: intervention.id }}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 outline-offset-[-2px] hover:bg-blouse-wash"
                    >
                      <span>
                        <span className="font-medium">{tEnum('enums.step', intervention.currentStep)}</span>
                        <span className="tabular block text-xs text-ink-soft">{formatDateTime(intervention.startedAt)}</span>
                      </span>
                      <Badge tone={intervention.status === 'COMPLETED' ? 'ok' : intervention.status === 'FALSE_ALARM' ? 'neutral' : 'warn'}>
                        {tEnum('enums.interventionStatus', intervention.status)}
                      </Badge>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <div className="grid content-start gap-6">
          <Panel title={t('clinician.patient.alerts')} aside={<LiveIndicator live={feed.live} />} flush>
            {alerts.length === 0 ? <p className="p-5 text-sm text-ink-soft">{t('clinician.patient.noAlert')}</p> : <AlertList alerts={alerts} showPatient={false} />}
          </Panel>

          <Panel title={t('clinician.patient.aiAnomalies')}>
            <AiAnomalyBadges anomalies={patient.aiAnomalies} />
          </Panel>

          <Panel title={t('clinician.patient.treatment')} flush>
            {patient.currentTreatment.length === 0 ? (
              <p className="p-5 text-sm text-ink-soft">{t('clinician.patient.noTreatment')}</p>
            ) : (
              <ul className="divide-y divide-line">
                {patient.currentTreatment.map((line) => (
                  <li key={`${line.codePct}-${line.prescribedAt}`} className="px-5 py-3 text-sm">
                    <p>
                      <span className="font-medium">{line.brandName}</span> <span className="text-ink-soft">({line.dci})</span>
                    </p>
                    <p>{line.dosage}</p>
                    <p className="text-xs text-ink-soft">
                      {tEnum('enums.medicineCategoryShort', line.category)}
                      {line.prescriber ? `, ${t('clinician.patient.prescribedBy', { name: line.prescriber })}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title={t('clinician.patient.coverage')}>
            {canSeeCoverage ? <CoverageFacts patient={patient} /> : <p className="text-sm text-ink-soft">{t('clinician.patient.coverageRestricted')}</p>}
          </Panel>

          <Panel title={t('clinician.patient.followUp')}>
            <Facts
              items={[
                [
                  t('clinician.patient.nextAppointment'),
                  patient.upcomingAppointments[0] ? (
                    <>
                      <span className="first-letter:uppercase">{formatSlot(patient.upcomingAppointments[0].start)}</span>
                      <span className="block text-xs text-ink-soft">
                        {[patient.upcomingAppointments[0].practitioner, tEnum('enums.mode', patient.upcomingAppointments[0].mode)].filter(Boolean).join(', ')}
                      </span>
                    </>
                  ) : (
                    t('app.none')
                  ),
                ],
                [
                  t('clinician.patient.devices'),
                  patient.devices.length === 0
                    ? t('app.none')
                    : patient.devices.map((device) => (
                        <span key={device.id} className="block">
                          <span className="font-mono text-xs">{device.id}</span> {device.model} —{' '}
                          {t(device.online ? 'clinician.patient.deviceOnline' : 'clinician.patient.deviceOffline')}
                        </span>
                      )),
                ],
              ]}
            />
          </Panel>
        </div>
      </div>
    </article>
  );
}

function CoverageFacts({ patient }: { patient: Patient }) {
  const coverage = patient.coverage;
  if (!coverage) return <p className="text-sm text-ink-soft">{t('clinician.patient.coverageUnavailable')}</p>;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={coverage.status === 'COVERED' ? 'ok' : coverage.status === 'CLOSED' ? 'danger' : 'warn'}>
          {tEnum('enums.coverageStatus', coverage.status)}
        </Badge>
        {coverage.closureReason ? <span className="text-sm">{tEnum('enums.closureReason', coverage.closureReason)}</span> : null}
      </div>
      {coverage.status === 'CLOSED' ? <p className="text-sm text-ink-soft">{t('clinician.patient.coverageClosedNote')}</p> : null}
      <Facts
        items={[
          [t('clinician.patient.cnamIdentifier'), <span className="tabular font-mono">{patient.cnamIdentifier ?? '—'}</span>],
          [t('clinician.patient.pathway'), tEnum('enums.pathway', coverage.pathway)],
          [
            t('clinician.patient.ceiling'),
            coverage.ceiling ? (
              <span className="tabular">
                {t('clinician.patient.ceilingValue', {
                  remaining: formatMillimes(coverage.ceiling.remainingMillimes),
                  ceiling: formatMillimes(coverage.ceiling.ceilingMillimes),
                })}
              </span>
            ) : (
              t('clinician.patient.noCeiling')
            ),
          ],
          [
            t('clinician.patient.apci'),
            coverage.activeApci.length === 0 ? t('app.none') : coverage.activeApci.map((apci) => `${apci.label} (n° ${apci.apciCode})`).join(', '),
          ],
          [t('clinician.patient.checkedAt'), <span className="tabular">{formatDateTime(coverage.checkedAt)}</span>],
        ]}
      />
    </div>
  );
}
