import { createContext, useContext } from 'react';

import type { AlertView } from '@/api/grpc/telemetry';

export interface AlertFeed {
  /** Most recent first: active alerts known at load time (gRPC) merged with the live ones (GraphQL over SSE). */
  alerts: AlertView[];
  /** True while the SSE subscription is open. */
  live: boolean;
  historyError: unknown;
  liveError: unknown;
  retry: () => void;
}

export const AlertFeedContext = createContext<AlertFeed | null>(null);

export function useAlertFeed(): AlertFeed {
  const feed = useContext(AlertFeedContext);
  if (!feed) throw new Error('useAlertFeed must be used inside <AlertFeedProvider>');
  return feed;
}
