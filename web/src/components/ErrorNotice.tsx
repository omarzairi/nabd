import { TriangleAlert } from 'lucide-react';

import { describeError } from '@/api/problem';
import { Button } from '@/components/ui/button';
import { t } from '@/i18n';
import { cn } from '@/lib/cn';

interface ErrorNoticeProps {
  error: unknown;
  onRetry?: () => void;
  className?: string;
}

/**
 * Renders any API failure in French: what happened (title), the server's explanation (detail), how to recover
 * (hint), the fields to fix, and the code / trace id needed to find the request in Grafana Tempo.
 */
export function ErrorNotice({ error, onRetry, className }: ErrorNoticeProps) {
  const view = describeError(error);
  return (
    <div role="alert" className={cn('border-l-4 border-news-3 bg-news-3-wash px-4 py-3 text-sm', className)}>
      <div className="flex items-start gap-3">
        <TriangleAlert className="mt-0.5 size-5 shrink-0 text-news-3" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-ink">{view.title}</p>
          {view.detail ? <p className="mt-1 text-ink">{view.detail}</p> : null}
          {view.hint ? <p className="mt-1 text-ink-soft">{view.hint}</p> : null}
          {view.fieldErrors.length > 0 ? (
            <div className="mt-2">
              <p className="font-medium">{t('errors.fields')}</p>
              <ul className="mt-1 list-disc pl-5">
                {view.fieldErrors.map((fieldError) => (
                  <li key={`${fieldError.field}-${fieldError.message}`}>
                    <code className="font-mono text-xs">{fieldError.field}</code> — {fieldError.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {view.code || view.traceId ? (
            <p className="mt-2 flex flex-wrap gap-x-5 font-mono text-xs text-ink-soft">
              {view.code ? <span>{`${t('errors.code')} ${view.code}`}</span> : null}
              {view.traceId ? <span>{`${t('errors.traceId')} ${view.traceId}`}</span> : null}
            </p>
          ) : null}
          {onRetry ? (
            <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
              {t('app.retry')}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
