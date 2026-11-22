import { UserManager, WebStorageStateStore } from 'oidc-client-ts';

import { config } from '@/config';

/** SPA route that receives the authorization code. It must not start with `/auth`: the gateway routes that prefix to Keycloak. */
export const CALLBACK_PATH = '/connexion/retour';

/**
 * OIDC Authorization Code + PKCE (S256) against the Keycloak realm behind the gateway — public client `nabd-web`.
 * The optional `delegate-ai` scope adds `svc-ai` to the token audience so the AI copilot can exchange the
 * user's token (RFC 8693) and act with the user's privileges only.
 */
export function createUserManager(): UserManager {
  const origin = window.location.origin;
  return new UserManager({
    authority: config.oidcAuthority,
    client_id: config.oidcClientId,
    redirect_uri: `${origin}${CALLBACK_PATH}`,
    post_logout_redirect_uri: `${origin}/`,
    response_type: 'code',
    scope: 'openid profile email delegate-ai',
    // Session-scoped storage: tokens disappear with the tab and are never written to localStorage.
    userStore: new WebStorageStateStore({ store: window.sessionStorage }),
    automaticSilentRenew: true,
    loadUserInfo: false,
    monitorSession: false,
  });
}
