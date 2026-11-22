import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { hub, PRESTATION_TYPES, summarizeCoverage, type CoverageSummary, type PrestationType } from '@/api/rest/hub';
import { usePatientId } from '@/auth/AuthContext';
import { ErrorNotice } from '@/components/ErrorNotice';
import { Field, Select } from '@/components/ui/form';
import { Badge, EmptyState, Facts, PageHeader, Panel, Spinner } from '@/components/ui/layout';
import { formatDate, formatDinars, t, tEnum } from '@/i18n';

/**
 * CNAM coverage of the signed-in patient. The browser speaks FHIR R5 to the integration hub, which translates
 * the request to the legacy SOAP operation `verifierDroitsCNAM` and the answer back to FHIR.
 */
export function CoveragePage() {
  const patientId = usePatientId();
  const [prestation, setPrestation] = useState<PrestationType>('CONSULTATION');

  const coverage = useQuery({
    queryKey: ['hub', 'coverage', patientId, prestation],
    queryFn: async () => summarizeCoverage(await hub.checkCoverage(patientId, prestation)),
  });
  const history = useQuery({ queryKey: ['hub', 'eob', patientId], queryFn: () => hub.careHistory(patientId) });

  return (
    <>
      <PageHeader title={t('patient.coverage.title')} lead={t('patient.coverage.lead')} />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
        <Panel
          title={t('patient.coverage.rights')}
          aside={
            <Field label={t('patient.coverage.prestation')} className="w-56">
              {(ids) => (
                <Select value={prestation} onChange={(event) => setPrestation(event.target.value as PrestationType)} {...ids}>
                  {PRESTATION_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {tEnum('patient.coverage.prestations', type)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          }
        >
          {coverage.isPending ? <Spinner label={t('patient.coverage.checking')} /> : null}
          {coverage.isError ? <ErrorNotice error={coverage.error} onRetry={() => void coverage.refetch()} /> : null}
          {coverage.data ? <CoverageResult summary={coverage.data} /> : null}
        </Panel>

        <Panel title={t('patient.coverage.history')} flush>
          {history.isPending ? <Spinner className="p-5" /> : null}
          {history.isError ? <ErrorNotice className="m-5" error={history.error} onRetry={() => void history.refetch()} /> : null}
          {history.data && history.data.entry.length === 0 ? (
            <div className="p-5">
              <EmptyState title={t('patient.coverage.noHistory')} />
            </div>
          ) : null}
          {history.data && history.data.entry.length > 0 ? (
            <ul className="divide-y divide-line">
              {history.data.entry.map(({ resource }, index) => {
                const number = resource.identifier?.[0]?.value;
                return (
                  <li key={number ?? index} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-5 py-3 text-sm">
                    <div>
                      <p className="font-medium">{formatDate(resource.created.slice(0, 10))}</p>
                      {number ? <p className="tabular font-mono text-xs text-ink-soft">{number}</p> : null}
                    </div>
                    <dl className="flex flex-wrap gap-x-5 text-right">
                      {(resource.total ?? []).map((total, totalIndex) => (
                        <div key={total.category.coding?.[0]?.code ?? totalIndex}>
                          <dt className="text-xs text-ink-soft">
                            {tEnum('patient.coverage.totals', total.category.coding?.[0]?.code ?? total.category.text)}
                          </dt>
                          <dd className="tabular">{formatDinars(total.amount.value)}</dd>
                        </div>
                      ))}
                    </dl>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </Panel>
      </div>
    </>
  );
}

function CoverageResult({ summary }: { summary: CoverageSummary }) {
  if (summary.inforce === null) {
    return (
      <div>
        <Badge tone="warn">{t('patient.coverage.unknown')}</Badge>
        <p className="mt-3 text-sm text-ink-soft">{summary.disposition ?? t('patient.coverage.unknownDetail')}</p>
      </div>
    );
  }
  const { ceiling } = summary;
  const usedShare = ceiling && ceiling.allowed > 0 ? Math.min(100, Math.round((ceiling.used / ceiling.allowed) * 100)) : 0;

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <Badge tone={summary.inforce ? 'ok' : 'danger'}>{t(summary.inforce ? 'patient.coverage.open' : 'patient.coverage.closed')}</Badge>
        {summary.disposition ? <p className="text-sm">{summary.disposition}</p> : null}
      </div>

      {!summary.inforce ? <p className="max-w-[60ch] text-sm text-ink-soft">{t('patient.coverage.closedNote')}</p> : null}

      {summary.coveredPercent !== undefined ? (
        <p>
          <span className="tabular font-display text-2xl font-semibold">{summary.coveredPercent} %</span>
          <span className="ml-3 text-sm text-ink-soft">{t('patient.coverage.coveredShare')}</span>
        </p>
      ) : null}

      {ceiling ? (
        <div>
          <div className="flex items-baseline justify-between gap-4 text-sm">
            <p className="font-medium">{t('patient.coverage.ceiling')}</p>
            <p className="tabular text-ink-soft">{t('patient.coverage.ceilingUsed', { used: formatDinars(ceiling.used), allowed: formatDinars(ceiling.allowed) })}</p>
          </div>
          <div
            role="meter"
            aria-label={t('patient.coverage.ceiling')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={usedShare}
            aria-valuetext={t('patient.coverage.ceilingUsed', { used: formatDinars(ceiling.used), allowed: formatDinars(ceiling.allowed) })}
            className="mt-2 h-3 border border-line-strong bg-paper"
          >
            <div className="h-full bg-blouse" style={{ width: `${usedShare}%` }} />
          </div>
          <p className="tabular mt-2 text-sm">{t('patient.coverage.remaining', { amount: formatDinars(ceiling.remaining) })}</p>
        </div>
      ) : summary.inforce ? (
        <p className="text-sm text-ink-soft">{t('patient.coverage.noCeiling')}</p>
      ) : null}

      {summary.periodStart && summary.periodEnd ? (
        <Facts items={[[t('patient.coverage.period'), t('patient.coverage.periodRange', { start: formatDate(summary.periodStart), end: formatDate(summary.periodEnd) })]]} />
      ) : null}
    </div>
  );
}
