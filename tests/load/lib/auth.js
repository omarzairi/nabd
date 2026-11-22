import http from 'k6/http';
import { fail } from 'k6';

// Inside the compose network Keycloak answers on keycloak:8080; from the host use http://localhost:8000/auth.
const KEYCLOAK_URL = __ENV.KEYCLOAK_URL || 'http://keycloak:8080/auth';
const TOKEN_URL = `${KEYCLOAK_URL}/realms/nabd/protocol/openid-connect/token`;

function requestToken(form, label) {
  const res = http.post(TOKEN_URL, form, { tags: { name: 'keycloak-token' } });
  if (res.status !== 200) {
    fail(`${label}: Keycloak returned ${res.status} — ${res.body}`);
  }
  return res.json('access_token');
}

/** OAuth2 client-credentials grant for a confidential service account (secrets live in deploy/compose/.env). */
export function clientCredentialsToken(clientId, clientSecret) {
  if (!clientSecret) {
    fail(`missing client secret for ${clientId} (see tests/README.md)`);
  }
  return requestToken(
    { grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret },
    clientId,
  );
}

/** Resource-owner password grant, only for a test client with direct access grants enabled. */
export function passwordToken(clientId, username, password) {
  return requestToken({ grant_type: 'password', client_id: clientId, username, password, scope: 'openid' }, username);
}
