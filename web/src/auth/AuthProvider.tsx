import type { User, UserManager } from 'oidc-client-ts';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { AuthContext, type AuthContextValue, type AuthStatus } from './AuthContext';
import { CALLBACK_PATH, createUserManager } from './oidc';
import { claimsFromAccessToken, type AccessClaims } from './roles';
import { session } from './session';

interface State {
  status: AuthStatus;
  claims: AccessClaims;
  error?: unknown;
}

const ANONYMOUS: State = { status: 'anonymous', claims: { roles: [] } };

const stateOf = (user: User | null): State =>
  user && !user.expired ? { status: 'authenticated', claims: claimsFromAccessToken(user.access_token) } : ANONYMOUS;

const currentUrl = (): string => `${window.location.pathname}${window.location.search}${window.location.hash}`;

/** Only same-origin relative paths are accepted as a post-login destination (no open redirect). */
const safeReturnTo = (value: unknown): string =>
  typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.startsWith(CALLBACK_PATH) ? value : '/';

interface AuthProviderProps {
  children: ReactNode;
  /** Injected in tests; the real manager is created lazily otherwise. */
  userManager?: UserManager;
}

/**
 * Owns the OIDC session: completes the redirect callback, restores an existing session, keeps the shared
 * access-token holder in sync and exposes sign-in / sign-out.
 */
export function AuthProvider({ children, userManager }: AuthProviderProps) {
  const [manager] = useState<UserManager>(() => userManager ?? createUserManager());

  const [state, setState] = useState<State>({ status: 'loading', claims: { roles: [] } });
  const userRef = useRef<User | null>(null);
  const started = useRef(false);

  const apply = useCallback((user: User | null) => {
    userRef.current = user;
    setState(stateOf(user));
  }, []);

  const signIn = useCallback(
    (returnTo?: string) => {
      void manager.signinRedirect({ state: { returnTo: safeReturnTo(returnTo ?? currentUrl()) } });
    },
    [manager],
  );

  const signOut = useCallback(() => {
    void manager.signoutRedirect();
  }, [manager]);

  useEffect(() => {
    session.bind(
      () => (userRef.current && !userRef.current.expired ? userRef.current.access_token : null),
      () => apply(null),
    );
  }, [apply]);

  useEffect(() => {
    // The authorization code is single-use: guard against the double invocation of effects in StrictMode.
    if (started.current) return;
    started.current = true;

    const restore = async (): Promise<void> => {
      if (window.location.pathname === CALLBACK_PATH) {
        const user = await manager.signinRedirectCallback();
        const returnTo = safeReturnTo((user.state as { returnTo?: unknown } | undefined)?.returnTo);
        window.history.replaceState(null, '', returnTo);
        apply(user);
        return;
      }
      apply(await manager.getUser());
    };

    restore().catch((error: unknown) => {
      window.history.replaceState(null, '', '/');
      userRef.current = null;
      setState({ status: 'error', claims: { roles: [] }, error });
    });
  }, [manager, apply]);

  useEffect(() => {
    const onLoaded = (user: User): void => apply(user);
    const onGone = (): void => apply(null);
    manager.events.addUserLoaded(onLoaded);
    manager.events.addUserUnloaded(onGone);
    manager.events.addAccessTokenExpired(onGone);
    manager.events.addSilentRenewError(onGone);
    return () => {
      manager.events.removeUserLoaded(onLoaded);
      manager.events.removeUserUnloaded(onGone);
      manager.events.removeAccessTokenExpired(onGone);
      manager.events.removeSilentRenewError(onGone);
    };
  }, [manager, apply]);

  const value = useMemo<AuthContextValue>(() => ({ ...state, signIn, signOut }), [state, signIn, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
