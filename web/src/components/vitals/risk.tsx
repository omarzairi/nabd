import { t, tEnum } from '@/i18n';
import { cn } from '@/lib/cn';

export type Risk = 'LOW' | 'LOW_MEDIUM' | 'MEDIUM' | 'HIGH';

/** Colours of the paper NEWS2 chart: white (0), yellow (1), orange (2), red (3). They encode clinical risk only. */
export const POINT_CLASS = [
  'bg-news-0 text-ink',
  'bg-news-1 text-ink',
  'bg-news-2 text-ink',
  'bg-news-3 text-white',
] as const;

const RISK_CLASS: Record<Risk, string> = {
  LOW: 'bg-news-0 text-ink',
  LOW_MEDIUM: 'bg-news-1 text-ink',
  MEDIUM: 'bg-news-2 text-ink',
  HIGH: 'bg-news-3 text-white',
};

interface RiskChipProps {
  risk: Risk | null | undefined;
  /** NEWS2 total, shown in front of the risk level when known. */
  score?: number | null;
  size?: 'sm' | 'lg';
  className?: string;
}

/** NEWS2 score and risk band. Colour is doubled by text, so it never carries the information alone. */
export function RiskChip({ risk, score, size = 'sm', className }: RiskChipProps) {
  if (!risk) {
    return <span className={cn('text-sm text-ink-soft', className)}>{t('clinician.news2.unknown')}</span>;
  }
  return (
    <span
      className={cn(
        'inline-flex items-center border border-ink/25 font-medium',
        size === 'lg' ? 'gap-3 px-4 py-2 text-base' : 'gap-2 px-2 py-0.5 text-xs',
        RISK_CLASS[risk],
        className,
      )}
    >
      {score !== null && score !== undefined ? (
        <span className={cn('tabular font-display font-semibold', size === 'lg' ? 'text-2xl leading-none' : 'text-sm')}>
          <span className="sr-only">{t('clinician.news2.score')} </span>
          {score}
        </span>
      ) : null}
      <span>{tEnum('enums.risk', risk)}</span>
    </span>
  );
}
