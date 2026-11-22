import { Sparkles } from 'lucide-react';

import type { Patient360Query } from '@/api/graphql/generated/graphql';
import { Badge } from '@/components/ui/layout';
import { formatDateTime, t, tEnum } from '@/i18n';

export type AiAnomalyView = NonNullable<Patient360Query['patient']>['aiAnomalies'][number];

/**
 * AI pre-alerts (ruling R21, spec §8.2): weak signals of the streaming anomaly detector, shown as « pré-alerte IA »
 * badges. Deliberately non-decisional: no action, no NEWS2 risk colour, and the note says so.
 */
export function AiAnomalyBadges({ anomalies }: { anomalies: readonly AiAnomalyView[] }) {
  return (
    <div className="grid gap-3">
      <p className="text-xs text-ink-soft">{t('clinician.patient.aiAnomaliesNote')}</p>
      {anomalies.length === 0 ? (
        <p className="text-sm text-ink-soft">{t('clinician.patient.noAiAnomaly')}</p>
      ) : (
        <ul className="grid gap-2" aria-label={t('clinician.patient.aiAnomalies')}>
          {anomalies.map((anomaly) => (
            <li key={anomaly.id} className="flex flex-wrap items-center gap-2 text-sm" data-decisional={String(anomaly.decisional)}>
              <Badge tone="info">
                <Sparkles aria-hidden className="size-3" />
                {t('clinician.patient.aiAnomalyBadge')}
              </Badge>
              <span className="font-medium">{tEnum('enums.anomalySeverity', anomaly.severity)}</span>
              <span className="text-ink-soft">{anomaly.vitalTypes.map((type) => tEnum('enums.vital', type)).join(', ')}</span>
              <span className="tabular text-ink-soft">
                {t('clinician.patient.aiAnomalyScore', { score: anomaly.score.toFixed(2) })}
              </span>
              <time className="tabular text-ink-soft" dateTime={anomaly.detectedAt}>
                {formatDateTime(anomaly.detectedAt)}
              </time>
              {anomaly.explanation ? <span className="basis-full text-ink-soft">{anomaly.explanation}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
