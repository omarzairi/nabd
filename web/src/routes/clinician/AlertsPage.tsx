import { useAlertFeed } from './AlertFeedContext';
import { AlertList } from './AlertList';
import { ErrorNotice } from '@/components/ErrorNotice';
import { EmptyState, PageHeader, Panel } from '@/components/ui/layout';
import { t } from '@/i18n';
import { cn } from '@/lib/cn';

export function LiveIndicator({ live }: { live: boolean }) {
  return (
    <p role="status" className="flex items-center gap-2 text-xs text-ink-soft">
      <span aria-hidden className={cn('size-2 rounded-full', live ? 'bg-ok' : 'bg-news-2')} />
      {t(live ? 'clinician.alerts.live' : 'clinician.alerts.offline')}
    </p>
  );
}

export function AlertsPage() {
  const feed = useAlertFeed();
  return (
    <>
      <PageHeader title={t('clinician.alerts.title')} lead={t('clinician.alerts.lead')} />
      <div className="grid max-w-4xl gap-4">
        {feed.liveError ? <ErrorNotice error={feed.liveError} /> : null}
        {feed.historyError ? <ErrorNotice error={feed.historyError} onRetry={feed.retry} /> : null}
        <Panel title={t('clinician.alerts.feed')} aside={<LiveIndicator live={feed.live} />} flush>
          {feed.alerts.length === 0 ? (
            <div className="p-5">
              <EmptyState title={t('clinician.alerts.none')}>{t('clinician.alerts.noneHint')}</EmptyState>
            </div>
          ) : (
            <AlertList alerts={feed.alerts} />
          )}
        </Panel>
      </div>
    </>
  );
}
