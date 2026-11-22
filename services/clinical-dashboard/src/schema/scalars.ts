import { GraphQLError, GraphQLScalarType, Kind, type ValueNode } from 'graphql';

const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

const invalid = (message: string) => new GraphQLError(message, { extensions: { code: 'BAD_USER_INPUT' } });

/** Normalised UTC form: `2026-11-17T10:20:42Z` (milliseconds kept only when non-zero). */
function toUtcIso(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().replace(/\.000Z$/, 'Z');
  if (typeof value === 'string' && DATE_TIME.test(value) && !Number.isNaN(Date.parse(value))) {
    return new Date(value).toISOString().replace(/\.000Z$/, 'Z');
  }
  throw invalid(`DateTime invalide : ${String(value)} (attendu ISO 8601, ex. 2026-11-17T10:20:42Z).`);
}

function toDate(value: unknown): string {
  if (typeof value === 'string' && DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    if (new Date(`${value}T00:00:00Z`).toISOString().startsWith(value)) return value;
  }
  throw invalid(`Date invalide : ${String(value)} (attendu AAAA-MM-JJ).`);
}

function toMillimes(value: unknown): bigint {
  let parsed: bigint;
  if (typeof value === 'bigint') parsed = value;
  else if (typeof value === 'number' && Number.isSafeInteger(value)) parsed = BigInt(value);
  else if (typeof value === 'string' && /^-?\d+$/.test(value)) parsed = BigInt(value);
  else throw invalid(`Millimes invalide : ${String(value)} (entier décimal attendu).`);
  if (parsed < INT64_MIN || parsed > INT64_MAX) throw invalid('Millimes hors de la plage 64 bits.');
  return parsed;
}

function literal(ast: ValueNode): unknown {
  if (ast.kind === Kind.STRING || ast.kind === Kind.INT) return ast.value;
  throw invalid('Littéral de type inattendu.');
}

/** `DateTime`: ISO 8601 instant, always serialised in UTC. */
export const DateTimeScalar = new GraphQLScalarType({
  name: 'DateTime',
  serialize: toUtcIso,
  parseValue: toUtcIso,
  parseLiteral: (ast) => toUtcIso(literal(ast)),
});

/** `Date`: ISO 8601 calendar date. */
export const DateScalar = new GraphQLScalarType({
  name: 'Date',
  serialize: toDate,
  parseValue: toDate,
  parseLiteral: (ast) => toDate(literal(ast)),
});

/** `Millimes`: signed 64-bit amount (TND × 1000) serialised as a decimal string (beyond the 32-bit `Int`). */
export const MillimesScalar = new GraphQLScalarType({
  name: 'Millimes',
  serialize: (value) => toMillimes(value).toString(),
  parseValue: toMillimes,
  parseLiteral: (ast) => toMillimes(literal(ast)),
});
