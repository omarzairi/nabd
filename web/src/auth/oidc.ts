import { UserManager, WebStorageStateStore } from 'oidc-client-ts';

import { config } from '@/config';

/** SPA route that receives the authorization code. It must not start with `/auth`: the gateway routes that prefix to Keycloak. */
export const CALLBACK_PATH = '/connexion/retour';

export const BASE_SCOPE = 'openid profile email';

/**
 * Optional scope that adds `svc-ai` to the token audience so the AI copilot can exchange the patient's token
 * (RFC 8693). It is requested only when a patient opens the assistant, never at sign-in.
 */
export const DELEGATE_AI_SCOPE = 'delegate-ai';

/**
 * OIDC Authorization Code + PKCE (S256) against the Keycloak realm behind the gateway — public client `nabd-web`.
 * Sign-in asks for the base scopes only (least privilege); see {@link DELEGATE_AI_SCOPE}.
 */
export function createUserManager(): UserManager {
  const origin = window.location.origin;
  return new UserManager({
    authority: config.oidcAuthority,
    client_id: config.oidcClientId,
    redirect_uri: `${origin}${CALLBACK_PATH}`,
    post_logout_redirect_uri: `${origin}/`,
    response_type: 'code',
    scope: BASE_SCOPE,
    // Session-scoped storage: tokens disappear with the tab and are never written to localStorage.
    userStore: new WebStorageStateStore({ store: window.sessionStorage }),
    automaticSilentRenew: true,
    loadUserInfo: false,
    monitorSession: false,
  });
}
