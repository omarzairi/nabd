import { X } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';

import { Button } from '@/components/ui/button';
import { t } from '@/i18n';
import { install } from '@/pwa';

const DISMISSED_KEY = 'nabd.install.dismissed';

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Invites the patient to install Nabd on their phone. Chrome and Android offer their own dialog; iPhone has none,
 * so the banner explains the Share-menu gesture instead. Hidden once installed or dismissed.
 */
export function InstallBanner() {
  const canPrompt = useSyncExternalStore(install.subscribe, install.canPrompt, () => false);
  const [dismissed, setDismissed] = useState(readDismissed);

  if (dismissed || install.isStandalone()) return null;
  const ios = install.isIos();
  if (!canPrompt && !ios) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      // Private browsing: the banner simply comes back next time.
    }
  };

  return (
    <aside aria-label={t('install.title')} className="mb-6 flex items-center gap-4 overflow-hidden rounded-xl border border-line bg-surface pr-3">
      <img src="/images/wrist-pulse.webp" alt="" className="h-24 w-24 shrink-0 object-cover object-[45%_50%]" />
      <div className="min-w-0 flex-1 py-3">
        <p className="font-semibold">{t('install.title')}</p>
        <p className="mt-0.5 text-sm text-ink-soft">{ios ? t('install.ios') : t('install.lead')}</p>
        {canPrompt ? (
          <Button size="sm" className="mt-2" onClick={() => void install.prompt()}>
            {t('install.action')}
          </Button>
        ) : null}
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label={t('install.dismiss')}
        className="self-start rounded-(--radius-control) p-2 text-ink-soft hover:bg-paper hover:text-ink"
      >
        <X className="size-4" aria-hidden />
      </button>
    </aside>
  );
}
