import { useAuth } from './AuthContext';
import { PulseLine } from '@/components/PulseLine';
import { Button } from '@/components/ui/button';
import { t } from '@/i18n';

/**
 * Landing screen for anonymous visitors. The pulse trace is the one signature element of the product
 * (« nabd » means pulse); the rest stays quiet. Credentials are entered on the Keycloak page, never here,
 * and no account or password is ever displayed.
 */
export function SignInScreen() {
  const auth = useAuth();
  return (
    <main className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
      <section className="flex flex-col justify-between gap-12 bg-ink px-6 py-10 text-white sm:px-12 lg:py-14">
        <p className="font-display text-lg font-semibold tracking-tight">
          {t('app.name')} <span lang="ar" dir="rtl" className="ml-2 font-sans text-base font-normal text-white/60">نبض</span>
        </p>
        <div>
          <PulseLine className="mb-8 h-24 w-full max-w-xl text-trace-hr" />
          <h1 className="max-w-[16ch] text-2xl leading-[1.02] sm:text-[3.5rem]">{t('auth.signInTitle')}</h1>
          <p className="mt-6 max-w-[52ch] text-base text-white/75">{t('auth.signInLead')}</p>
        </div>
        <p className="text-xs text-white/50">{t('app.tagline')}</p>
      </section>

      <section className="flex flex-col justify-center gap-8 px-6 py-10 sm:px-12">
        {auth.status === 'error' ? (
          <div role="alert" className="border-l-4 border-news-3 bg-news-3-wash px-4 py-3 text-sm">
            <p className="font-semibold">{t('auth.signInFailedTitle')}</p>
            <p className="mt-1 text-ink-soft">{t('auth.signInFailedDetail')}</p>
          </div>
        ) : null}
        <div>
          <Button size="lg" onClick={() => auth.signIn()}>
            {t('auth.signIn')}
          </Button>
        </div>
      </section>
    </main>
  );
}
