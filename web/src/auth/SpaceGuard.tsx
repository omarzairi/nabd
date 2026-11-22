import type { ReactNode } from 'react';

import { useAuth } from './AuthContext';
import { canAccess, homeSpace, spacePath, type Space } from './roles';
import { SignInScreen } from './SignInScreen';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/layout';
import { t } from '@/i18n';

/**
 * Role-based guard of a space. Anonymous visitors get the sign-in screen, signed-in people without the
 * required realm role get an explicit French 403 screen with a way back to their own space.
 * UX only — the gateway and every service enforce the same roles on the token.
 */
export function SpaceGuard({ space, children }: { space: Space; children: ReactNode }) {
  const auth = useAuth();

  if (auth.status === 'loading') {
    return (
      <div className="grid min-h-dvh place-items-center">
        <Spinner label={t('auth.signingIn')} />
      </div>
    );
  }
  if (auth.status !== 'authenticated') return <SignInScreen />;
  if (canAccess(auth.claims.roles, space)) return <>{children}</>;

  const home = homeSpace(auth.claims.roles);
  return (
    <main className="mx-auto grid min-h-dvh max-w-xl content-center gap-4 px-6">
      <h1 className="text-xl">{t('auth.forbiddenTitle')}</h1>
      <p className="text-base text-ink-soft">
        {home
          ? t('auth.forbiddenDetail', { username: auth.claims.username ?? '—', space: t(`spaces.${space}`) })
          : t('auth.forbiddenNoRole')}
      </p>
      <div className="flex flex-wrap gap-3">
        {home ? (
          <Button asChild>
            <a href={spacePath(home)}>{t('auth.goHome')}</a>
          </Button>
        ) : null}
        <Button variant="secondary" onClick={auth.signOut}>
          {t('auth.signOut')}
        </Button>
      </div>
    </main>
  );
}
