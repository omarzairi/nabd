import { useQueries } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';

import { PROBES, runProbe, type ProbeState } from './probes';
import { Button } from '@/components/ui/button';
import { Badge, PageHeader, Panel } from '@/components/ui/layout';
import { t } from '@/i18n';

const TONE: Record<ProbeState, 'ok' | 'warn' | 'danger'> = { up: 'ok', degraded: 'warn', down: 'danger' };

/**
 * Platform status seen from where the users are: each service is probed through the gateway in its own
 * protocol (OIDC, REST, GraphQL, gRPC-Web, FHIR, SOAP), every fifteen seconds.
 */
export function StatusPage() {
  const results = useQueries({
    queries: PROBES.map((probe) => ({
      queryKey: ['status', probe.id],
      queryFn: () => runProbe(probe),
      refetchInterval: 15_000,
      staleTime: 0,
      retry: false,
    })),
  });

  const settled = results.filter((result) => result.data);
  const up = settled.filter((result) => result.data?.state === 'up').length;
  const refreshing = results.some((result) => result.isFetching);

  return (
    <>
      <PageHeader
        title={t('admin.status.title')}
        lead={t('admin.status.lead')}
        actions={
          <Button variant="secondary" disabled={refreshing} onClick={() => results.forEach((result) => void result.refetch())}>
            <RefreshCw aria-hidden className={refreshing ? 'animate-spin' : undefined} />
            {t('admin.status.refresh')}
          </Button>
        }
      />

      <p role="status" className="mb-4 text-base">
        {settled.length === PROBES.length ? t('admin.status.summary', { up, total: PROBES.length }) : t('admin.status.checking')}
      </p>

      <Panel flush>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <thead className="border-b border-line bg-paper text-xs text-ink-soft">
              <tr>
                <th scope="col" className="px-5 py-2 font-medium">{t('admin.status.colService')}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t('admin.status.colProtocol')}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t('admin.status.colState')}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t('admin.status.colLatency')}</th>
                <th scope="col" className="px-5 py-2 font-medium">{t('admin.status.colDetail')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {PROBES.map((probe, index) => {
                const result = results[index]?.data;
                return (
                  <tr key={probe.id}>
                    <th scope="row" className="px-5 py-3 text-left font-normal">
                      <span className="font-medium">{t(`admin.status.services.${probe.id}`)}</span>
                      <span className="block font-mono text-xs break-all text-ink-soft">{probe.target}</span>
                    </th>
                    <td className="px-3 py-3">{probe.protocol}</td>
                    <td className="px-3 py-3">
                      {result ? <Badge tone={TONE[result.state]}>{t(`admin.status.states.${result.state}`)}</Badge> : <span className="text-ink-soft">…</span>}
                    </td>
                    <td className="tabular px-3 py-3 text-right font-mono text-xs">{result ? t('admin.durationMs', { ms: result.latencyMs }) : ''}</td>
                    <td className="px-5 py-3 font-mono text-xs text-ink-soft">{result?.detail}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
      <p className="mt-4 max-w-[70ch] text-xs text-ink-soft">{t('admin.status.note')}</p>
    </>
  );
}
