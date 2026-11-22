/**
 * Service-to-service identity of the dashboard (`svc-dashboard`, OAuth 2.0 client credentials against Keycloak).
 * Every outbound call to the portal, the telemetry service and the mediation hub carries this token; the end user's
 * rights are enforced by the dashboard itself before any call is made.
 */
export interface TokenProvider {
  token(): Promise<string | null>;
}

/** Local runs without Keycloak (or tests): a fixed token, or none. */
export class StaticTokenProvider implements TokenProvider {
  constructor(private readonly value: string | null) {}
  async token(): Promise<string | null> {
    return this.value;
  }
}

export interface ClientCredentialsSettings {
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

/** Refresh this long before expiry. */
const SAFETY_MARGIN_MS = 30_000;

export class ClientCredentialsTokenProvider implements TokenProvider {
  private cached: { value: string; expiresAt: number } | null = null;
  private inflight: Promise<string> | null = null;

  constructor(private readonly settings: ClientCredentialsSettings) {}

  private now(): number {
    return this.settings.now?.() ?? Date.now();
  }

  async token(): Promise<string> {
    if (this.cached && this.now() < this.cached.expiresAt - SAFETY_MARGIN_MS) return this.cached.value;
    this.inflight ??= this.fetchToken().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async fetchToken(): Promise<string> {
    const { tokenUrl, clientId, clientSecret } = this.settings;
    const response = await (this.settings.fetch ?? fetch)(tokenUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`).toString('base64')}`,
      },
      body: new URLSearchParams({ grant_type: 'client_credentials' }).toString(),
      signal: AbortSignal.timeout(this.settings.timeoutMs ?? 5_000),
    });
    if (!response.ok) throw new Error(`Jeton de service refusé par Keycloak (HTTP ${response.status}).`);
    const body = (await response.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new Error('Réponse de Keycloak sans access_token.');
    this.cached = { value: body.access_token, expiresAt: this.now() + (body.expires_in ?? 60) * 1000 };
    return body.access_token;
  }
}
