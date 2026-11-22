import { POINT_CLASS, RiskChip, type Risk } from './risk';
import { formatTime, t, tEnum } from '@/i18n';
import { cn } from '@/lib/cn';

export interface News2 {
  total: number;
  risk: Risk | null;
  spo2Scale?: string | null;
  redParameter?: string | null;
  complete: boolean;
  computedAt?: string | null;
  monitoringFrequency?: string | null;
  components: readonly { parameter: string; value: number; points: number }[];
}

/** Order of the rows on the paper NEWS2 observation chart. */
const ORDER = ['RESPIRATORY_RATE', 'SPO2', 'SUPPLEMENTAL_OXYGEN', 'SYSTOLIC_BP', 'PULSE', 'CONSCIOUSNESS', 'TEMPERATURE'];

const UNITS: Record<string, string> = {
  RESPIRATORY_RATE: '/min',
  SPO2: '%',
  SYSTOLIC_BP: 'mmHg',
  PULSE: '/min',
  TEMPERATURE: '°C',
};

function displayValue(parameter: string, value: number, points: number): string {
  // These two parameters are categorical: NEWS2 scores them 0 (air / alert) or more (oxygen / altered).
  if (parameter === 'SUPPLEMENTAL_OXYGEN') return points > 0 ? t('app.yes') : t('app.no');
  if (parameter === 'CONSCIOUSNESS') return points > 0 ? t('clinician.news2.altered') : t('clinician.news2.alert');
  const formatted = parameter === 'TEMPERATURE' ? value.toFixed(1).replace('.', ',') : String(Math.round(value));
  return `${formatted} ${UNITS[parameter] ?? ''}`.trim();
}

/**
 * NEWS2 breakdown drawn like the chart clinicians know: one row per parameter, its measured value and a
 * score cell (0–3) in the chart's own colour. A single parameter at 3 ("red score") is called out.
 */
export function News2Breakdown({ news2 }: { news2: News2 }) {
  const rows = [...news2.components].sort((a, b) => ORDER.indexOf(a.parameter) - ORDER.indexOf(b.parameter));
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <RiskChip risk={news2.risk} score={news2.total} size="lg" />
        <p className="text-right text-xs text-ink-soft">
          {news2.spo2Scale ? <span className="block">{tEnum('enums.spo2Scale', news2.spo2Scale)}</span> : null}
          {news2.computedAt ? <span className="tabular block">{t('clinician.news2.computedAt', { time: formatTime(news2.computedAt) })}</span> : null}
        </p>
      </div>

      <table className="mt-4 w-full text-left text-sm">
        <caption className="sr-only">{t('clinician.news2.caption')}</caption>
        <thead className="text-xs text-ink-soft">
          <tr className="border-b border-line">
            <th scope="col" className="py-1.5 font-medium">{t('clinician.news2.parameter')}</th>
            <th scope="col" className="py-1.5 text-right font-medium">{t('clinician.news2.value')}</th>
            <th scope="col" className="w-14 py-1.5 text-center font-medium">{t('clinician.news2.points')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const points = Math.max(0, Math.min(3, row.points));
            return (
              <tr key={row.parameter} className="border-b border-line">
                <th scope="row" className="py-1.5 font-normal">
                  {tEnum('enums.news2Parameter', row.parameter)}
                  {row.parameter === news2.redParameter ? (
                    <span className="ml-2 text-xs font-semibold text-news-3">{t('clinician.news2.red')}</span>
                  ) : null}
                </th>
                <td className="tabular py-1.5 text-right">{displayValue(row.parameter, row.value, row.points)}</td>
                <td className="p-0">
                  <span className={cn('tabular mx-auto grid h-8 w-10 place-items-center border-x border-line font-semibold', POINT_CLASS[points])}>{points}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {!news2.complete ? <p className="mt-3 text-xs text-ink-soft">{t('clinician.news2.partial')}</p> : null}
      {news2.monitoringFrequency ? (
        <p className="mt-3 text-sm">{t('clinician.news2.monitoring', { frequency: news2.monitoringFrequency })}</p>
      ) : null}
    </div>
  );
}
