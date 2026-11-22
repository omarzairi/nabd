import { describe, expect, it } from 'vitest';
import { ClientCredentialsTokenProvider } from '../../src/datasources/service-token.js';

function tokenEndpoint(expiresIn = 300) {
  const requests: Array<{ url: string; body: string; authorization: string | null }> = [];
  let issued = 0;
  const fetchFn = async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push({ url: request.url, body: await request.text(), authorization: request.headers.get('authorization') });
    issued += 1;
    return Response.json({ access_token: `token-${issued}`, token_type: 'Bearer', expires_in: expiresIn });
  };
  return { requests, fetchFn };
}

describe('svc-dashboard client-credentials token', () => {
  const settings = {
    tokenUrl: 'http://keycloak:8080/auth/realms/nabd/protocol/openid-connect/token',
    clientId: 'svc-dashboard',
    clientSecret: 's3cr3t',
  };

  it('requests a client_credentials token with HTTP Basic client authentication', async () => {
    const endpoint = tokenEndpoint();
    const provider = new ClientCredentialsTokenProvider({ ...settings, fetch: endpoint.fetchFn });

    expect(await provider.token()).toBe('token-1');
    expect(endpoint.requests[0]?.url).toBe(settings.tokenUrl);
    expect(endpoint.requests[0]?.body).toBe('grant_type=client_credentials');
    expect(endpoint.requests[0]?.authorization).toBe(`Basic ${Buffer.from('svc-dashboard:s3cr3t').toString('base64')}`);
  });

  it('caches the token until shortly before expiry and shares one request between concurrent callers', async () => {
    const endpoint = tokenEndpoint(300);
    let now = 1_000_000;
    const provider = new ClientCredentialsTokenProvider({ ...settings, fetch: endpoint.fetchFn, now: () => now });

    const [a, b] = await Promise.all([provider.token(), provider.token()]);
    expect([a, b]).toEqual(['token-1', 'token-1']);
    now += 200_000;
    expect(await provider.token()).toBe('token-1');
    now += 80_000; // within the 30 s safety margin
    expect(await provider.token()).toBe('token-2');
    expect(endpoint.requests).toHaveLength(2);
  });

  it('fails when the identity provider refuses the client', async () => {
    const provider = new ClientCredentialsTokenProvider({
      ...settings,
      fetch: async () => Response.json({ error: 'unauthorized_client' }, { status: 401 }),
    });
    await expect(provider.token()).rejects.toThrow(/401/);
  });
});
