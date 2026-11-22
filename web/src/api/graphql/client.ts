import { createClient as createSseClient } from 'graphql-sse';
import { Client, cacheExchange, fetchExchange, subscriptionExchange } from 'urql';

import { session } from '@/auth/session';
import { endpoints } from '@/config';

/**
 * GraphQL client of the clinical dashboard (`/api/graphql` behind the gateway).
 *  - queries and mutations: HTTP POST;
 *  - subscriptions: GraphQL over SSE, "distinct connections" mode — one `text/event-stream` response per
 *    subscription, which the gateway streams unbuffered. The bearer token travels in the Authorization
 *    header (possible because graphql-sse uses `fetch`, not `EventSource`).
 */
export function createGraphQLClient(url: string = endpoints.graphql): Client {
  const sse = createSseClient({
    url,
    headers: () => session.authorization(),
    // Reconnect quietly after a network blip or a gateway restart during the demo.
    retryAttempts: 10,
    retry: (retries) => new Promise((resolve) => setTimeout(resolve, Math.min(1000 * 2 ** retries, 15_000))),
  });

  return new Client({
    url,
    requestPolicy: 'cache-and-network',
    fetchOptions: () => ({ headers: { ...session.authorization(), 'Accept-Language': 'fr' } }),
    exchanges: [
      cacheExchange,
      fetchExchange,
      subscriptionExchange({
        forwardSubscription: (operation) => ({
          subscribe: (sink) => ({
            unsubscribe: sse.subscribe({ ...operation, query: operation.query ?? '' }, sink),
          }),
        }),
      }),
    ],
  });
}
