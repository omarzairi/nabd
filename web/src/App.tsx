import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { useState } from 'react';
import { Toaster } from 'sonner';
import { Provider as GraphQLProvider } from 'urql';

import { createGraphQLClient } from '@/api/graphql/client';
import { ApiError } from '@/api/problem';
import { useAuth } from '@/auth/AuthContext';
import { AuthProvider } from '@/auth/AuthProvider';
import { Spinner } from '@/components/ui/layout';
import { t } from '@/i18n';
import { router } from '@/router';

const createQueryClient = (): QueryClient =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        refetchOnWindowFocus: false,
        // Client errors will not fix themselves; retry transient failures once.
        retry: (failures, error) => failures < 1 && !(error instanceof ApiError && (error.status ?? 500) < 500),
      },
    },
  });

function Routes() {
  const auth = useAuth();
  // The router starts once the redirect callback is settled, so it reads the restored URL.
  if (auth.status === 'loading') {
    return (
      <div className="grid min-h-dvh place-items-center">
        <Spinner label={t('auth.signingIn')} />
      </div>
    );
  }
  return <RouterProvider router={router} />;
}

export function App() {
  const [queryClient] = useState(createQueryClient);
  const [graphqlClient] = useState(() => createGraphQLClient());
  return (
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <GraphQLProvider value={graphqlClient}>
          <Routes />
          <Toaster position="bottom-right" toastOptions={{ className: 'font-sans' }} />
        </GraphQLProvider>
      </QueryClientProvider>
    </AuthProvider>
  );
}
