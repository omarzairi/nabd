import { ClipboardList, Stethoscope, UserRound, type LucideIcon } from 'lucide-react';
import qrcode from 'qrcode-generator';
import { useMemo } from 'react';

import { useAuth } from './AuthContext';
import { PulseLine } from '@/components/PulseLine';
import { Button } from '@/components/ui/button';
import { t, type MessageKey } from '@/i18n';

const SPACES: readonly { icon: LucideIcon; title: MessageKey; detail: MessageKey }[] = [
  { icon: UserRound, title: 'spaces.patient', detail: 'auth.spaceDetail.patient' },
  { icon: Stethoscope, title: 'spaces.soignant', detail: 'auth.spaceDetail.soignant' },
  { icon: ClipboardList, title: 'spaces.admin', detail: 'auth.spaceDetail.admin' },
];

/**
 * Landing screen for anonymous visitors: a photograph of care at home, the pulse trace (« nabd » means pulse),
 * one action, and a QR code that opens the patient app on a phone. Credentials are entered on the Keycloak page,
 * never here, and no account or password is ever displayed.
 */
export function SignInScreen() {
  const auth = useAuth();
  const appUrl = `${window.location.origin}/patient/accueil`;

  return (
    <main className="grid min-h-dvh bg-paper lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <section className="relative isolate flex min-h-[26rem] flex-col justify-between overflow-hidden px-6 pt-[max(1.5rem,env(safe-area-inset-top))] pb-8 text-white sm:px-12 lg:min-h-dvh lg:py-14">
        <img src="/images/home-visit.webp" alt="" className="absolute inset-0 -z-20 size-full object-cover object-[30%_40%]" />
        <div className="absolute inset-0 -z-10 bg-gradient-to-t from-ink via-ink/80 to-ink/25" />
        <p className="font-display text-lg font-semibold tracking-tight">
          {t('app.name')} <span lang="ar" dir="rtl" className="ml-2 font-sans text-base font-normal text-white/70">نبض</span>
        </p>
        <div>
          <PulseLine className="mb-6 h-16 w-full max-w-xl text-trace-hr sm:h-20" />
          <h1 className="max-w-[16ch] text-[2.25rem] leading-[1.02] sm:text-[3.5rem]">{t('auth.signInTitle')}</h1>
          <p className="mt-5 max-w-[52ch] text-base text-white/85">{t('auth.signInLead')}</p>
        </div>
      </section>

      <section className="flex flex-col justify-center gap-10 px-6 py-10 sm:px-12 lg:py-14">
        {auth.status === 'error' ? (
          <div role="alert" className="border-l-4 border-news-3 bg-news-3-wash px-4 py-3 text-sm">
            <p className="font-semibold">{t('auth.signInFailedTitle')}</p>
            <p className="mt-1 text-ink-soft">{t('auth.signInFailedDetail')}</p>
          </div>
        ) : null}

        <div>
          <h2 className="text-lg">{t('auth.accessTitle')}</h2>
          <p className="mt-2 max-w-[46ch] text-ink-soft">{t('auth.accessLead')}</p>
          <Button size="lg" className="mt-6 w-full sm:w-auto sm:min-w-56" onClick={() => auth.signIn()}>
            {t('auth.signIn')}
          </Button>
        </div>

        <ul className="space-y-5">
          {SPACES.map(({ icon: Icon, title, detail }) => (
            <li key={title} className="flex gap-4">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-blouse-wash text-blouse">
                <Icon className="size-5" aria-hidden />
              </span>
              <span>
                <span className="block font-semibold">{t(title)}</span>
                <span className="block text-sm text-ink-soft">{t(detail)}</span>
              </span>
            </li>
          ))}
        </ul>

        {/* Pointless on the phone itself: there, the install banner of the patient space takes over. */}
        <figure className="hidden items-center gap-5 border-t border-line pt-8 sm:flex">
          <QrCode value={appUrl} className="size-28 shrink-0 rounded-lg bg-white p-2 text-ink" />
          <figcaption>
            <span className="block font-semibold">{t('auth.appTitle')}</span>
            <span className="mt-1 block text-sm text-ink-soft">{t('auth.appLead')}</span>
          </figcaption>
        </figure>
      </section>
    </main>
  );
}

/** QR code drawn as one SVG path (no markup injection): each dark module is a 1×1 square. */
function QrCode({ value, className }: { value: string; className?: string }) {
  const { size, path } = useMemo(() => {
    const code = qrcode(0, 'M');
    code.addData(value);
    code.make();
    const count = code.getModuleCount();
    let d = '';
    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        if (code.isDark(row, col)) d += `M${col} ${row}h1v1h-1z`;
      }
    }
    return { size: count, path: d };
  }, [value]);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={t('auth.appQrLabel')} className={className} shapeRendering="crispEdges">
      <path d={path} fill="currentColor" />
    </svg>
  );
}
