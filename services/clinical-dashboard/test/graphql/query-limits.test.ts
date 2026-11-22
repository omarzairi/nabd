import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.js';
import { tokens } from '../support/tokens.js';
import { AHMED } from '../fixtures.js';

describe('query limits', () => {
  let app: TestApp;
  let token: string;

  beforeEach(async () => {
    app = await createTestApp();
    token = await tokens.medecin();
  });

  // patient(1) interventions(2) alert(3) intervention(4) alert(5) intervention(6) patient(7) …
  const nested = (levels: number) => {
    const chain = ['interventions', 'alert', 'intervention', 'alert', 'intervention', 'patient', 'alerts'];
    let selection = 'id';
    for (let i = levels - 3; i >= 0; i -= 1) selection = `${chain[i]} { ${selection} }`;
    return `query { patient(id: "${AHMED}") { ${selection} } }`;
  };

  it('accepts a query of depth 8 and rejects depth 9 with QUERY_TOO_COMPLEX', async () => {
    const eight = await app.gql(nested(8), { token });
    expect(eight.body.errors).toBeUndefined();

    const nine = await app.gql(nested(9), { token });
    expect(nine.body.data).toBeUndefined();
    expect(nine.body.errors?.[0]?.extensions?.code).toBe('QUERY_TOO_COMPLEX');
    expect(nine.body.errors?.[0]?.message).toMatch(/9/);
  });

  it('counts depth through fragments', async () => {
    const query = `
      fragment Deep on Intervention { alert { intervention { patient { alerts { id } } } } }
      query { patient(id: "${AHMED}") { interventions { alert { intervention { ...Deep } } } } }`;
    const { body } = await app.gql(query, { token });
    expect(body.errors?.[0]?.extensions?.code).toBe('QUERY_TOO_COMPLEX');
  });

  it('rejects a shallow but too costly query (list multipliers, variables included)', async () => {
    const costly = `query ($n: Int) { patients(first: $n) { edges { node { alerts(first: 100) { patient { coverage { status } } } } } } }`;
    const rejected = await app.gql(costly, { token, variables: { n: 100 } });
    expect(rejected.body.errors?.[0]?.extensions?.code).toBe('QUERY_TOO_COMPLEX');
    expect(app.hub.log.count('checkCoverages')).toBe(0); // rejected before execution

    const accepted = await app.gql(costly, { token, variables: { n: 2 } });
    expect(accepted.body.errors).toBeUndefined();
  });

  it('allows introspection in development only', async () => {
    const introspection = '{ __schema { queryType { name } } }';
    expect((await app.gql(introspection, { token })).body.data).toEqual({ __schema: { queryType: { name: 'Query' } } });

    const production = await createTestApp({ production: true });
    const { body } = await production.gql(introspection, { token });
    expect(body.data).toBeUndefined();
    expect(body.errors?.[0]?.message).toMatch(/[Ii]ntrospection/);
  });

  it('accepts only persisted documents when an allow-list is configured', async () => {
    const document = '{ interventions { id } }';
    const hash = createHash('sha256').update(document).digest('hex');
    const locked = await createTestApp({ persistedDocuments: new Map([[hash, document]]) });

    const arbitrary = await locked.gql(document, { token });
    expect(arbitrary.body.errors?.[0]?.extensions?.code).toBe('PERSISTED_QUERY_NOT_FOUND');

    const response = await locked.yoga.fetch('http://localhost/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ extensions: { persistedQuery: { version: 1, sha256Hash: hash } } }),
    });
    expect(await response.json()).toEqual({ data: { interventions: [] } });

    const unknown = await locked.yoga.fetch('http://localhost/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ extensions: { persistedQuery: { version: 1, sha256Hash: 'f'.repeat(64) } } }),
    });
    expect(((await unknown.json()) as any).errors[0].extensions.code).toBe('PERSISTED_QUERY_NOT_FOUND');
  });
});
