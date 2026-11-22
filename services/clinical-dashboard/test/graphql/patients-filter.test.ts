import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.js';
import { tokens } from '../support/tokens.js';
import { AHMED, FATMA, LEILA, MOHAMED, SALMA, YOUSSEF } from '../fixtures.js';

const LIST = /* GraphQL */ `
  query ($filter: PatientFilter, $first: Int, $after: String) {
    patients(filter: $filter, first: $first, after: $after) {
      totalCount
      edges { cursor node { id riskLevel } }
      pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
    }
  }
`;

describe('Query.patients — dynamic filtering and Relay pagination', () => {
  let app: TestApp;
  let token: string;

  beforeEach(async () => {
    app = await createTestApp();
    token = await tokens.medecin();
  });

  const ids = async (filter: Record<string, unknown>) => {
    const { body } = await app.gql(LIST, { token, variables: { filter, first: 20 } });
    expect(body.errors).toBeUndefined();
    return body.data.patients.edges.map((e: { node: { id: string } }) => e.node.id);
  };

  it('orders the directory by family name then given name', async () => {
    // Ben Salah, Gharbi, Hammami, Jaziri, Mansouri, Trabelsi
    expect(await ids({})).toEqual([AHMED, MOHAMED, YOUSSEF, SALMA, LEILA, FATMA]);
  });

  it('filters by service, pathology (ICD-10 prefix or label) and name; criteria are cumulative', async () => {
    expect(await ids({ service: 'CARDIOLOGY' })).toEqual([AHMED, LEILA]);
    expect(await ids({ pathology: 'J44' })).toEqual([FATMA]);
    expect(await ids({ pathology: 'diabète' })).toEqual([MOHAMED]);
    expect(await ids({ pathology: 'chute' })).toEqual([YOUSSEF]);
    expect(await ids({ search: 'salma' })).toEqual([SALMA]);
    expect(await ids({ service: 'CARDIOLOGY', pathology: 'I48' })).toEqual([LEILA]);
  });

  it('filters by current NEWS2 risk with a single batched telemetry call, reused by the riskLevel field', async () => {
    const { body } = await app.gql(LIST, { token, variables: { filter: { riskLevel: 'HIGH' }, first: 20 } });

    expect(body.data.patients.totalCount).toBe(3);
    expect(body.data.patients.edges.map((e: any) => [e.node.id, e.node.riskLevel])).toEqual([
      [AHMED, 'HIGH'],
      [SALMA, 'HIGH'],
      [FATMA, 'HIGH'],
    ]);
    expect(app.telemetry.log.count('getVitalsSnapshots')).toBe(1);
    expect(await ids({ service: 'CARDIOLOGY', riskLevel: 'MEDIUM' })).toEqual([LEILA]);
  });

  it('pages with stable cursors: a node keeps its cursor across pages and filters', async () => {
    const seen: string[] = [];
    const cursors = new Map<string, string>();
    let after: string | null = null;
    let pages = 0;
    for (;;) {
      const { body }: { body: any } = await app.gql(LIST, { token, variables: { first: 2, after } });
      expect(body.errors).toBeUndefined();
      const connection: any = body.data.patients;
      expect(connection.totalCount).toBe(6);
      expect(connection.pageInfo.hasPreviousPage).toBe(after !== null);
      for (const edge of connection.edges) {
        seen.push(edge.node.id);
        cursors.set(edge.node.id, edge.cursor);
      }
      pages += 1;
      if (!connection.pageInfo.hasNextPage) break;
      after = connection.pageInfo.endCursor;
    }

    expect(pages).toBe(3);
    expect(seen).toEqual([AHMED, MOHAMED, YOUSSEF, SALMA, LEILA, FATMA]);

    const filtered = await app.gql(LIST, { token, variables: { filter: { service: 'CARDIOLOGY' }, first: 5 } });
    for (const edge of filtered.body.data.patients.edges) expect(edge.cursor).toBe(cursors.get(edge.node.id));

    const resumed = await app.gql(LIST, { token, variables: { first: 1, after: cursors.get(SALMA) } });
    expect(resumed.body.data.patients.edges[0].node.id).toBe(LEILA);
  });

  it('rejects page sizes above 100 and unknown cursors with BAD_USER_INPUT', async () => {
    const tooMany = await app.gql(LIST, { token, variables: { first: 101 } });
    expect(tooMany.body.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');

    const badCursor = await app.gql(LIST, { token, variables: { first: 2, after: 'not-a-cursor' } });
    expect(badCursor.body.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
  });
});
