/**
 * Installable patient app (PWA). The browser fires `beforeinstallprompt` once, possibly before React mounts: it is
 * captured here at start-up and replayed to the install banner. The service worker (public/sw.js) is registered in
 * production builds only, so development never serves a stale bundle.
 */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

export function startPwa(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
  });
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').catch(() => undefined));
  }
}

export const install = {
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** True when the browser offers its own install dialog (Chrome, Edge, Android). */
  canPrompt: (): boolean => deferred !== null,
  prompt: async (): Promise<boolean> => {
    const event = deferred;
    if (!event) return false;
    deferred = null;
    notify();
    await event.prompt();
    return (await event.userChoice).outcome === 'accepted';
  },
  /** Already running as an installed app. */
  isStandalone: (): boolean =>
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true,
  /** iPhone and iPad have no install dialog: the person adds the app from the Share menu. */
  isIos: (): boolean => /iphone|ipad|ipod/i.test(navigator.userAgent),
};
