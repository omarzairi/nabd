import { GraphQLError } from 'graphql';
import type { Plugin } from 'graphql-yoga';
import { isAsyncIterable } from 'graphql-yoga';
import type { Datasource, GraphQLContext } from '../resolvers/context.js';

const LABELS: Readonly<Record<Datasource, string>> = {
  'patient-portal': 'portail patient',
  telemetry: 'télémétrie',
  'integration-hub': 'médiation CNAM',
};

export function upstreamErrors(degraded: ReadonlySet<Datasource>): GraphQLError[] {
  return [...degraded].map(
    (datasource) =>
      new GraphQLError(`Service amont indisponible (${LABELS[datasource]}) : données partielles.`, {
        extensions: { code: 'UPSTREAM_UNAVAILABLE', datasource },
      }),
  );
}

/**
 * Appends one `UPSTREAM_UNAVAILABLE` error per failed datasource to a result whose fields fell back to null /
 * empty lists (partial data instead of a failed query).
 */
export function useUpstreamDegradation(): Plugin<GraphQLContext> {
  return {
    onExecute({ args }) {
      return {
        onExecuteDone({ result, setResult }) {
          const context = args.contextValue as GraphQLContext;
          if (isAsyncIterable(result) || context.degraded.size === 0) return;
          setResult({ ...result, errors: [...(result.errors ?? []), ...upstreamErrors(context.degraded)] });
        },
      };
    },
    /** Subscriptions: each event reports the datasources that failed while resolving that event only. */
    onSubscribe({ args }) {
      return {
        onSubscribeResult() {
          return {
            onNext({ result, setResult }) {
              const context = args.contextValue as GraphQLContext;
              if (context.degraded.size === 0) return;
              setResult({ ...result, errors: [...(result.errors ?? []), ...upstreamErrors(context.degraded)] });
              context.degraded.clear();
            },
          };
        },
      };
    },
  };
}
