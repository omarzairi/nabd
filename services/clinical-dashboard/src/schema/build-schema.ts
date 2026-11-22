import { readFile } from 'node:fs/promises';
import type { GraphQLSchema } from 'graphql';
import { makeExecutableSchema } from '@graphql-tools/schema';
import type { IResolvers } from '@graphql-tools/utils';
import { resolvers } from '../resolvers/index.js';
import { applyAuthDirective } from './auth-directive.js';

/** SDL-first: the contract `contracts/graphql/clinical-dashboard.graphql` is read at runtime, never copied. */
export function loadSchemaSdl(schemaPath: string): Promise<string> {
  return readFile(schemaPath, 'utf8');
}

/**
 * Executable schema = contract SDL + resolvers + `@auth` transform. Any resolver that does not match a field of
 * the contract fails at startup (`requireResolversToMatchSchema`).
 */
export function buildDashboardSchema(sdl: string): GraphQLSchema {
  const schema = makeExecutableSchema({
    typeDefs: sdl,
    resolvers: resolvers as IResolvers,
    resolverValidationOptions: { requireResolversToMatchSchema: 'error' },
  });
  return applyAuthDirective(schema);
}
