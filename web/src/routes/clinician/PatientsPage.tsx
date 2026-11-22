import { Link, getRouteApi } from '@tanstack/react-router';
import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from 'urql';

import { PatientListQuery } from '@/api/graphql/documents/patients';
import type { PatientFilter } from '@/api/graphql/generated/graphql';
import { errorFromGraphQL } from '@/api/problem';
import { ErrorNotice } from '@/components/ErrorNotice';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/form';
import { EmptyState, PageHeader, Spinner } from '@/components/ui/layout';
import { RiskChip } from '@/components/vitals/risk';
import { t, tEnum } from '@/i18n';
import type { PatientListSearch } from '@/router';

const route = getRouteApi('/soignant/patients');
const PAGE_SIZE = 4;
const SERVICES = ['CARDIOLOGY', 'PNEUMOLOGY', 'ENDOCRINOLOGY', 'GERIATRICS', 'EMERGENCY'] as const;
const RISKS = ['HIGH', 'MEDIUM', 'LOW_MEDIUM', 'LOW'] as const;

const toFilter = (search: PatientListSearch): PatientFilter => ({
  service: search.service,
  riskLevel: search.risque,
  pathology: search.pathologie,
  search: search.recherche,
});

/**
 * Patient list: server-side dynamic filtering (service, pathology, risk, free text) and Relay cursor
 * pagination. Filters are URL search parameters; each loaded page is its own cached GraphQL query.
 */
export function PatientsPage() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const filterKey = JSON.stringify(search);

  const update = (patch: Partial<PatientListSearch>) =>
    void navigate({ search: (previous) => ({ ...previous, ...patch }), replace: true });

  return (
    <>
      <PageHeader title={t('clinician.patients.title')} lead={t('clinician.patients.lead')} />

      <form role="search" aria-label={t('clinician.patients.filters')} className="mb-6 grid gap-4 border border-line bg-surface p-5 sm:grid-cols-2 xl:grid-cols-4" onSubmit={(event) => event.preventDefault()}>
        <DebouncedField label={t('clinician.patients.search')} placeholder={t('clinician.patients.searchPlaceholder')} value={search.recherche ?? ''} onCommit={(value) => update({ recherche: value || undefined })} icon />
        <DebouncedField label={t('clinician.patients.pathology')} placeholder={t('clinician.patients.pathologyPlaceholder')} value={search.pathologie ?? ''} onCommit={(value) => update({ pathologie: value || undefined })} />
        <Field label={t('clinician.patients.service')}>
          {(ids) => (
            <Select value={search.service ?? ''} onChange={(event) => update({ service: (event.target.value || undefined) as PatientListSearch['service'] })} {...ids}>
              <option value="">{t('clinician.patients.allServices')}</option>
              {SERVICES.map((service) => (
                <option key={service} value={service}>
                  {tEnum('enums.service', service)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('clinician.patients.risk')}>
          {(ids) => (
            <Select value={search.risque ?? ''} onChange={(event) => update({ risque: (event.target.value || undefined) as PatientListSearch['risque'] })} {...ids}>
              <option value="">{t('clinician.patients.allRisks')}</option>
              {RISKS.map((risk) => (
                <option key={risk} value={risk}>
                  {tEnum('enums.risk', risk)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </form>

      {/* A new filter restarts pagination from the first page. */}
      <PatientPages key={filterKey} filter={toFilter(search)} />
    </>
  );
}

function DebouncedField({ label, placeholder, value, onCommit, icon = false }: { label: string; placeholder: string; value: string; onCommit: (value: string) => void; icon?: boolean }) {
  const [draft, setDraft] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  // The URL (and so the GraphQL query) follows the text 300 ms after the last keystroke.
  const onChange = (next: string): void => {
    setDraft(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => onCommit(next.trim()), 300);
  };
  return (
    <Field label={label}>
      {(ids) => (
        <div className="relative">
          {icon ? <Search className="pointer-events-none absolute top-3 left-3 size-4 text-ink-soft" aria-hidden /> : null}
          <Input type="search" value={draft} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} className={icon ? 'pl-9' : undefined} {...ids} />
        </div>
      )}
    </Field>
  );
}

function PatientPages({ filter }: { filter: PatientFilter }) {
  // Cursors of the pages loaded so far; `null` is the first page.
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [total, setTotal] = useState<number | null>(null);

  return (
    <section aria-label={t('clinician.patients.results')}>
      <p role="status" className="mb-3 text-sm text-ink-soft">
        {total === null ? '' : t(total === 1 ? 'clinician.patients.countOne' : 'clinician.patients.count', { count: total })}
      </p>
      <div className="border border-line bg-surface">
        <div className="hidden grid-cols-[minmax(0,3fr)_minmax(0,2fr)_minmax(0,4fr)_9rem] gap-4 border-b border-line bg-paper px-5 py-2 text-xs text-ink-soft md:grid" aria-hidden>
          <span>{t('clinician.patients.colPatient')}</span>
          <span>{t('clinician.patients.colService')}</span>
          <span>{t('clinician.patients.colConditions')}</span>
          <span>{t('clinician.patients.colNews2')}</span>
        </div>
        <ul className="divide-y divide-line">
          {cursors.map((cursor, index) => (
            <PatientPage
              key={cursor ?? 'first'}
              filter={filter}
              after={cursor}
              isLast={index === cursors.length - 1}
              onTotal={setTotal}
              onLoadMore={(next) => setCursors((previous) => (previous.includes(next) ? previous : [...previous, next]))}
            />
          ))}
        </ul>
      </div>
    </section>
  );
}

interface PatientPageProps {
  filter: PatientFilter;
  after: string | null;
  isLast: boolean;
  onTotal: (total: number) => void;
  onLoadMore: (cursor: string) => void;
}

function PatientPage({ filter, after, isLast, onTotal, onLoadMore }: PatientPageProps) {
  const [result, refetch] = useQuery({ query: PatientListQuery, variables: { filter, first: PAGE_SIZE, after } });
  const connection = result.data?.patients;
  const totalCount = connection?.totalCount;

  useEffect(() => {
    if (totalCount !== undefined) onTotal(totalCount);
  }, [totalCount, onTotal]);

  if (result.error && !connection) {
    return (
      <li className="p-5">
        <ErrorNotice error={errorFromGraphQL(result.error)} onRetry={() => refetch({ requestPolicy: 'network-only' })} />
      </li>
    );
  }
  if (!connection) {
    return (
      <li className="p-5">
        <Spinner />
      </li>
    );
  }
  if (connection.edges.length === 0 && after === null) {
    return (
      <li className="p-5">
        <EmptyState title={t('clinician.patients.none')}>{t('clinician.patients.noneHint')}</EmptyState>
      </li>
    );
  }

  const { hasNextPage, endCursor } = connection.pageInfo;
  return (
    <>
      {connection.edges.map(({ node }) => (
        <li key={node.id}>
          <Link
            to="/soignant/patients/$patientId"
            params={{ patientId: node.id }}
            className="grid gap-x-4 gap-y-1 px-5 py-3.5 outline-offset-[-2px] hover:bg-blouse-wash md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_minmax(0,4fr)_9rem] md:items-center"
          >
            <span>
              <span className="font-display text-base font-semibold">{node.fullName}</span>
              <span className="block text-xs text-ink-soft">
                {t('clinician.patients.ageSex', { age: node.age, sex: tEnum('enums.sex', node.sex).toLowerCase() })}
              </span>
            </span>
            <span className="text-sm">{tEnum('enums.service', node.service)}</span>
            <span className="text-sm text-ink-soft">
              {node.conditions.length === 0
                ? t('clinician.patients.noCondition')
                : node.conditions.map((condition) => `${condition.label}${condition.apci ? ` (${t('clinician.patients.apci')})` : ''}`).join(', ')}
            </span>
            <span>
              <RiskChip risk={node.riskLevel} score={node.news2?.total} />
            </span>
          </Link>
        </li>
      ))}
      {isLast && hasNextPage && endCursor ? (
        <li className="px-5 py-3">
          <Button variant="secondary" onClick={() => onLoadMore(endCursor)}>
            {t('clinician.patients.loadMore')}
          </Button>
        </li>
      ) : null}
    </>
  );
}
