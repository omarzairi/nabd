import { Link, getRouteApi } from '@tanstack/react-router';
import { ArrowLeft, CheckCheck, ShieldX } from 'lucide-react';
import { useState, type SyntheticEvent } from 'react';
import { toast } from 'sonner';
import { useMutation, useQuery, useSubscription } from 'urql';

import { LiveIndicator } from './AlertsPage';
import { statusTone } from './InterventionsPage';
import {
  AcknowledgeInterventionMutation,
  InterventionQuery,
  InterventionUpdatedSubscription,
  MarkFalseAlarmMutation,
} from '@/api/graphql/documents/interventions';
import type { InterventionFieldsFragment } from '@/api/graphql/generated/graphql';
import { errorFromGraphQL, type ApiError } from '@/api/problem';
import { useAuth } from '@/auth/AuthContext';
import { BpmnProcess } from '@/components/bpmn/BpmnProcess';
import { ErrorNotice } from '@/components/ErrorNotice';
import { SourceBadge } from '@/components/SourceBadge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/form';
import { Badge, EmptyState, Facts, Panel, Spinner } from '@/components/ui/layout';
import { RiskChip } from '@/components/vitals/risk';
import { formatDateTime, formatTime, t, tEnum } from '@/i18n';
import { cn } from '@/lib/cn';

const route = getRouteApi('/soignant/interventions/$interventionId');

/** States in which a physician can still act on the intervention. */
const OPEN_STATUSES = new Set(['IN_PROGRESS', 'AWAITING_ACK', 'ESCALATED']);

/**
 * Emergency intervention sheet: the live BPMN diagram of the orchestrated process, the step history, the
 * briefing (written by the language model or by rules — always labelled) and the two medical decisions:
 * acknowledge, or declare a false alarm (which triggers the saga compensations).
 */
export function InterventionDetailPage() {
  const { interventionId } = route.useParams();
  const [result, refetch] = useQuery({ query: InterventionQuery, variables: { id: interventionId } });
  const [updates] = useSubscription<{ interventionUpdated: InterventionFieldsFragment }, InterventionFieldsFragment>(
    { query: InterventionUpdatedSubscription, variables: { id: interventionId } },
    (_previous, event) => event.interventionUpdated,
  );

  const fetched = result.data?.intervention;
  // The subscription payload is the freshest state; fall back to the query until the first event.
  const intervention = updates.data && updates.data.id === interventionId ? updates.data : fetched;

  return (
    <>
      <Link to="/soignant/interventions" className="mb-5 inline-flex items-center gap-1.5 text-sm text-blouse underline underline-offset-4 hover:text-blouse-deep">
        <ArrowLeft className="size-4" aria-hidden />
        {t('clinician.intervention.back')}
      </Link>

      {result.fetching && !intervention ? <Spinner /> : null}
      {result.error ? (
        <ErrorNotice className="mb-6" error={errorFromGraphQL(result.error)} onRetry={() => refetch({ requestPolicy: 'network-only' })} />
      ) : null}
      {updates.error ? <ErrorNotice className="mb-6" error={errorFromGraphQL(updates.error)} /> : null}
      {result.data && !intervention ? <EmptyState title={t('clinician.intervention.notFound')} /> : null}
      {intervention ? <InterventionView intervention={intervention} live={updates.fetching && !updates.error} /> : null}
    </>
  );
}

function InterventionView({ intervention, live }: { intervention: InterventionFieldsFragment; live: boolean }) {
  const { claims } = useAuth();
  const isPhysician = claims.roles.includes('medecin');
  const open = OPEN_STATUSES.has(intervention.status);
  const [dialog, setDialog] = useState<'acknowledge' | 'falseAlarm' | null>(null);

  return (
    <article>
      <header className="mb-8 flex flex-wrap items-end justify-between gap-6 border-b border-line pb-6">
        <div>
          <h1 className="text-xl sm:text-2xl">{t('clinician.intervention.title', { name: intervention.patient.fullName })}</h1>
          <p className="mt-2 text-base text-ink-soft">
            {intervention.alert ? `${tEnum('enums.alertType', intervention.alert.type)} — ${intervention.alert.message}` : null}
          </p>
          <p className="mt-2 flex flex-wrap items-center gap-2">
            <Badge tone={statusTone(intervention.status)}>{tEnum('enums.interventionStatus', intervention.status)}</Badge>
            {intervention.escalated ? <Badge tone="danger">{t('clinician.intervention.escalated')}</Badge> : null}
            {intervention.alert ? <RiskChip risk={intervention.alert.risk} /> : null}
            <Link
              to="/soignant/patients/$patientId"
              params={{ patientId: intervention.patient.id }}
              className="text-sm text-blouse underline underline-offset-4 hover:text-blouse-deep"
            >
              {t('clinician.intervention.openPatient')}
            </Link>
          </p>
        </div>

        {open ? (
          isPhysician ? (
            <div className="flex flex-wrap gap-3">
              <Button onClick={() => setDialog('acknowledge')}>
                <CheckCheck aria-hidden />
                {t('clinician.intervention.acknowledge')}
              </Button>
              <Button variant="secondary" onClick={() => setDialog('falseAlarm')}>
                <ShieldX aria-hidden />
                {t('clinician.intervention.falseAlarm')}
              </Button>
            </div>
          ) : (
            <p className="max-w-[36ch] text-sm text-ink-soft">{t('clinician.intervention.physicianOnly')}</p>
          )
        ) : null}
      </header>

      <div className="grid gap-6">
        <Panel title={t('clinician.intervention.process')} aside={<LiveIndicator live={live} />} flush>
          <BpmnProcess steps={intervention.steps} currentStep={intervention.currentStep} />
        </Panel>

        <div className="grid gap-6 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <SheetPanel intervention={intervention} />

          <div className="grid content-start gap-6">
            <Panel title={t('clinician.intervention.steps')} flush>
              <ol className="divide-y divide-line">
                {intervention.steps.map((step) => (
                  <li key={step.step} className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3 px-5 py-2.5 text-sm">
                    <time className="tabular pt-0.5 font-mono text-xs text-ink-soft" dateTime={step.startedAt ?? undefined}>
                      {formatTime(step.startedAt)}
                    </time>
                    <div>
                      <p className={cn('font-medium', step.step === intervention.currentStep && open ? 'text-ink' : '')}>
                        {tEnum('enums.step', step.step)}{' '}
                        <span className={cn('font-normal', step.status === 'FAILED' ? 'text-news-3' : 'text-ink-soft')}>
                          — {tEnum('enums.stepStatus', step.status).toLowerCase()}
                        </span>
                      </p>
                      {step.detail ? <p className="text-ink-soft">{step.detail}</p> : null}
                    </div>
                  </li>
                ))}
              </ol>
            </Panel>

            <Panel title={t('clinician.intervention.outcome')}>
              <Facts
                items={[
                  [t('clinician.intervention.routing'), tEnum('enums.routing', intervention.routingDecision)],
                  [t('clinician.intervention.coverage'), tEnum('enums.coverageStatus', intervention.coverageStatus)],
                  [t('clinician.intervention.billing'), tEnum('enums.billingStatus', intervention.billingStatus)],
                  [t('clinician.intervention.careSheet'), <span className="tabular font-mono">{intervention.careSheetNumber ?? '—'}</span>],
                  [t('clinician.intervention.started'), <span className="tabular">{formatDateTime(intervention.startedAt)}</span>],
                  [
                    t('clinician.intervention.acknowledged'),
                    intervention.acknowledgedAt
                      ? `${formatDateTime(intervention.acknowledgedAt)}${intervention.acknowledgedBy ? ` — ${intervention.acknowledgedBy}` : ''}`
                      : '—',
                  ],
                  ...(intervention.acknowledgementNote ? [[t('clinician.intervention.note'), intervention.acknowledgementNote] as const] : []),
                  ...(intervention.falseAlarmReason ? [[t('clinician.intervention.falseAlarmReason'), intervention.falseAlarmReason] as const] : []),
                ]}
              />
            </Panel>
          </div>
        </div>
      </div>

      {dialog ? <DecisionDialog kind={dialog} interventionId={intervention.id} onClose={() => setDialog(null)} /> : null}
    </article>
  );
}

function SheetPanel({ intervention }: { intervention: InterventionFieldsFragment }) {
  const sheet = intervention.sheet;
  if (!sheet) {
    return (
      <Panel title={t('clinician.intervention.sheet')}>
        <p className="text-sm text-ink-soft">{t('clinician.intervention.sheetPending')}</p>
      </Panel>
    );
  }
  return (
    <Panel title={t('clinician.intervention.sheet')} aside={<SourceBadge source={sheet.source} model={sheet.model} />}>
      <p className="max-w-[70ch] text-base">{sheet.summary}</p>
      <p className="mt-2 text-xs text-ink-soft">
        {t(sheet.source === 'LLM' ? 'clinician.intervention.sheetLlmNote' : 'clinician.intervention.sheetRulesNote')}{' '}
        <span className="tabular">{t('clinician.intervention.generatedAt', { time: formatDateTime(sheet.generatedAt) })}</span>
      </p>

      <h3 className="mt-6 text-sm font-semibold">{t('clinician.intervention.findings')}</h3>
      <ul className="mt-2 divide-y divide-line border-y border-line">
        {sheet.findings.map((finding) => (
          <li key={`${finding.sourceRef}-${finding.statement}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-sm">
            <span>{finding.statement}</span>
            <code className="font-mono text-xs text-ink-soft" title={t('clinician.intervention.sourceRef')}>
              {finding.sourceRef}
            </code>
          </li>
        ))}
      </ul>

      <h3 className="mt-6 text-sm font-semibold">{t('clinician.intervention.recommendations')}</h3>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
        {sheet.recommendations.map((recommendation) => (
          <li key={recommendation}>{recommendation}</li>
        ))}
      </ul>

      <div className="mt-6 grid gap-6 sm:grid-cols-2">
        <div>
          <h3 className="text-sm font-semibold">{t('clinician.intervention.allergies')}</h3>
          {sheet.allergies.length === 0 ? (
            <p className="mt-2 text-sm text-ink-soft">{t('clinician.intervention.noAllergy')}</p>
          ) : (
            <ul className="mt-2 space-y-1 text-sm font-medium text-news-3">
              {sheet.allergies.map((allergy) => (
                <li key={allergy}>{allergy}</li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h3 className="text-sm font-semibold">{t('clinician.intervention.treatments')}</h3>
          {sheet.currentTreatments.length === 0 ? (
            <p className="mt-2 text-sm text-ink-soft">{t('app.none')}</p>
          ) : (
            <ul className="mt-2 space-y-1 text-sm">
              {sheet.currentTreatments.map((treatment) => (
                <li key={treatment}>{treatment}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Panel>
  );
}

function DecisionDialog({ kind, interventionId, onClose }: { kind: 'acknowledge' | 'falseAlarm'; interventionId: string; onClose: () => void }) {
  const [text, setText] = useState('');
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [acknowledging, acknowledge] = useMutation(AcknowledgeInterventionMutation);
  const [marking, markFalseAlarm] = useMutation(MarkFalseAlarmMutation);
  const pending = acknowledging.fetching || marking.fetching;
  const falseAlarm = kind === 'falseAlarm';

  const submit = async (event: SyntheticEvent): Promise<void> => {
    event.preventDefault();
    const value = text.trim();
    if (falseAlarm && value === '') {
      setMissing(true);
      return;
    }
    const result = falseAlarm
      ? await markFalseAlarm({ id: interventionId, reason: value })
      : await acknowledge({ id: interventionId, note: value || null });
    if (result.error) {
      setError(errorFromGraphQL(result.error));
      return;
    }
    toast.success(t(falseAlarm ? 'clinician.intervention.falseAlarmDone' : 'clinician.intervention.acknowledgeDone'));
    onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={t(falseAlarm ? 'clinician.intervention.falseAlarmTitle' : 'clinician.intervention.acknowledgeTitle')}
      description={t(falseAlarm ? 'clinician.intervention.falseAlarmLead' : 'clinician.intervention.acknowledgeLead')}
    >
      <form onSubmit={(event) => void submit(event)} noValidate className="grid gap-5">
        <Field
          label={t(falseAlarm ? 'clinician.intervention.falseAlarmReason' : 'clinician.intervention.noteOptional')}
          error={missing ? t('clinician.intervention.reasonRequired') : undefined}
        >
          {(ids) => (
            <Textarea
              value={text}
              maxLength={1000}
              onChange={(event) => {
                setText(event.target.value);
                setMissing(false);
              }}
              {...ids}
            />
          )}
        </Field>
        {error ? <ErrorNotice error={error} /> : null}
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="ghost" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button type="submit" variant={falseAlarm ? 'danger' : 'primary'} disabled={pending}>
            {t(falseAlarm ? 'clinician.intervention.falseAlarmConfirm' : 'clinician.intervention.acknowledgeConfirm')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
