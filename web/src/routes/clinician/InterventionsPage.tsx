import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useQuery, useSubscription } from 'urql';

import { LiveIndicator } from './AlertsPage';
import { InterventionListQuery, InterventionUpdatedSubscription } from '@/api/graphql/documents/interventions';
import type { InterventionFieldsFragment, InterventionStatus } from '@/api/graphql/generated/graphql';
import { errorFromGraphQL } from '@/api/problem';
import { ErrorNotice } from '@/components/ErrorNotice';
import { SourceBadge } from '@/components/SourceBadge';
import { Field, Select } from '@/components/ui/form';
import { Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/layout';
import { RiskChip } from '@/components/vitals/risk';
import { formatDateTime, t, tEnum } from '@/i18n';

const STATUSES: readonly InterventionStatus[] = ['AWAITING_ACK', 'ESCALATED', 'IN_PROGRESS', 'COMPLETED', 'FALSE_ALARM', 'FAILED'];

export const statusTone = (status: InterventionStatus): 'ok' | 'warn' | 'danger' | 'neutral' | 'info' =>
  status === 'COMPLETED' ? 'ok' : status === 'FALSE_ALARM' ? 'neutral' : status === 'IN_PROGRESS' ? 'info' : status === 'AWAITING_ACK' ? 'warn' : 'danger';

/**
 * Emergency interventions, most recent first. The list is loaded once (GraphQL query) and then kept current
 * by the `interventionUpdated` subscription (SSE): a new intervention appears without any refresh.
 */
export function InterventionsPage() {
  const [status, setStatus] = useState<InterventionStatus | ''>('');
  const [result, refetch] = useQuery({ query: InterventionListQuery, variables: { status: status || null } });

  const [updates] = useSubscription<{ interventionUpdated: InterventionFieldsFragment }, Map<string, InterventionFieldsFragment>>(
    { query: InterventionUpdatedSubscription, variables: {} },
    (previous = new Map<string, InterventionFieldsFragment>(), event) => new Map(previous).set(event.interventionUpdated.id, event.interventionUpdated),
  );

  const live = updates.data ?? new Map<string, InterventionFieldsFragment>();
  const listed = result.data?.interventions ?? [];
  const listedIds = new Set(listed.map((intervention) => intervention.id));
  const interventions = [
    ...[...live.values()].filter((intervention) => !listedIds.has(intervention.id)),
    ...listed.map((intervention) => live.get(intervention.id) ?? intervention),
  ]
    .filter((intervention) => status === '' || intervention.status === status)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));

  return (
    <>
      <PageHeader title={t('clinician.interventions.title')} lead={t('clinician.interventions.lead')} />

      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <Field label={t('clinician.interventions.status')} className="w-64">
          {(ids) => (
            <Select value={status} onChange={(event) => setStatus(event.target.value as InterventionStatus | '')} {...ids}>
              <option value="">{t('clinician.interventions.allStatuses')}</option>
              {STATUSES.map((value) => (
                <option key={value} value={value}>
                  {tEnum('enums.interventionStatus', value)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <LiveIndicator live={updates.fetching && !updates.error} />
      </div>

      {result.fetching && !result.data ? <Spinner /> : null}
      {result.error ? <ErrorNotice className="mb-4" error={errorFromGraphQL(result.error)} onRetry={() => refetch({ requestPolicy: 'network-only' })} /> : null}
      {updates.error ? <ErrorNotice className="mb-4" error={errorFromGraphQL(updates.error)} /> : null}
      {result.data && interventions.length === 0 ? (
        <EmptyState title={t('clinician.interventions.none')}>{t('clinician.interventions.noneHint')}</EmptyState>
      ) : null}

      <ul className="grid gap-3">
        {interventions.map((intervention) => (
          <li key={intervention.id} className="animate-feed-in border border-line bg-surface">
            <Link
              to="/soignant/interventions/$interventionId"
              params={{ interventionId: intervention.id }}
              className="grid gap-x-6 gap-y-2 px-5 py-4 outline-offset-[-2px] hover:bg-blouse-wash md:grid-cols-[minmax(0,3fr)_minmax(0,3fr)_auto] md:items-center"
            >
              <span>
                <span className="font-display text-base font-semibold">{intervention.patient.fullName}</span>
                <span className="block text-sm text-ink-soft">
                  {intervention.alert ? tEnum('enums.alertType', intervention.alert.type) : tEnum('enums.service', intervention.patient.service)}
                </span>
                <span className="tabular block text-xs text-ink-soft">{formatDateTime(intervention.startedAt)}</span>
              </span>
              <span className="text-sm">
                <span className="text-ink-soft">{t('clinician.interventions.currentStep')}</span>{' '}
                <span className="font-medium">{tEnum('enums.step', intervention.currentStep)}</span>
                {intervention.routingDecision ? <span className="block text-ink-soft">{tEnum('enums.routing', intervention.routingDecision)}</span> : null}
              </span>
              <span className="flex flex-wrap items-center gap-2 md:justify-end">
                {intervention.alert ? <RiskChip risk={intervention.alert.risk} /> : null}
                {intervention.sheet ? <SourceBadge source={intervention.sheet.source} /> : null}
                <Badge tone={statusTone(intervention.status)}>{tEnum('enums.interventionStatus', intervention.status)}</Badge>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
