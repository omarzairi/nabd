import type { GraphQLSchema } from 'graphql';
import { GraphQLError } from 'graphql';
import { createYoga, type Plugin, type YogaServerInstance } from 'graphql-yoga';
import { authenticate, type TokenVerifier } from '../auth/jwt.js';
import { DomainError } from '../domain/errors.js';
import { createLoaders } from '../loaders/loaders.js';
import type { DashboardServices, GraphQLContext } from '../resolvers/context.js';
import { CONTEXT_HTTP_STATUS, maskDashboardError, toGraphQLError } from './errors.js';
import { usePersistedDocuments } from './persisted-documents.js';
import { useQueryLimits } from './query-limits.js';
import { useUpstreamDegradation } from './upstream-plugin.js';

export interface YogaSettings {
  production: boolean;
  maxDepth: number;
  maxCost: number;
  persistedDocuments: ReadonlyMap<string, string> | null;
  plugins?: Array<Plugin<GraphQLContext>>;
}

export type DashboardYoga = YogaServerInstance<Record<string, never>, GraphQLContext>;

/** Builds the per-operation context: authenticated principal + fresh DataLoaders. */
export async function buildContext(
  request: Request,
  services: DashboardServices,
  verifier: TokenVerifier,
): Promise<GraphQLContext> {
  let principal;
  try {
    principal = await authenticate(request, verifier);
  } catch (error) {
    if (error instanceof DomainError) throw toGraphQLError(error, undefined, CONTEXT_HTTP_STATUS);
    throw new GraphQLError('Validation du jeton impossible.', { extensions: { code: 'INTERNAL_SERVER_ERROR' } });
  }
  const sources = { ...services, now: () => services.clock.now() };
  const context: GraphQLContext = {
    principal,
    services,
    loaders: createLoaders(sources),
    degraded: new Set(),
    // `this`: Yoga hands resolvers a merged copy of this object, which is the one to refresh.
    renewLoaders(this: GraphQLContext) {
      this.loaders = createLoaders(sources);
      this.degraded.clear();
    },
  };
  return context;
}

/** GraphQL Yoga server (GraphQL over HTTP + GraphQL over SSE for subscriptions) on `/graphql`. */
export function createDashboardYoga(
  schema: GraphQLSchema,
  services: DashboardServices,
  verifier: TokenVerifier,
  settings: YogaSettings,
): DashboardYoga {
  return createYoga<Record<string, never>, GraphQLContext>({
    schema,
    graphqlEndpoint: '/graphql',
    landingPage: false,
    graphiql: !settings.production,
    logging: false,
    maskedErrors: { maskError: maskDashboardError },
    context: ({ request }) => buildContext(request, services, verifier),
    plugins: [
      ...(settings.persistedDocuments ? [usePersistedDocuments<GraphQLContext>(settings.persistedDocuments)] : []),
      useQueryLimits<GraphQLContext>(settings),
      useUpstreamDegradation(),
      ...(settings.plugins ?? []),
    ],
  });
}
