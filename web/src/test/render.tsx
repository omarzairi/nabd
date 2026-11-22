import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, type RenderResult } from '@testing-library/react';
import type { ReactElement } from 'react';
import { vi } from 'vitest';

import { fakeAccessToken } from './tokens';
import { AuthContext, type AuthContextValue, type AuthStatus } from '@/auth/AuthContext';
import type { Role } from '@/auth/roles';
import { session } from '@/auth/session';

export const PATIENT_ID = '0190a000-0000-7000-8000-000000000002';

interface Options {
  roles?: Role[];
  status?: AuthStatus;
  patientId?: string;
  username?: string;
  scopes?: string[];
}

export interface Rendered extends RenderResult {
  auth: AuthContextValue;
  /** The bearer token the API clients send for this render. */
  token: string;
}

/** Renders a component inside the providers it needs, signed in with the given realm roles. */
export function renderWithProviders(ui: ReactElement, options: Options = {}): Rendered {
  const { roles = ['patient'], status = 'authenticated', patientId = PATIENT_ID, username = 'fatma.trabelsi', scopes = ['openid'] } = options;
  const token = fakeAccessToken({ realm_access: { roles }, patient_id: patientId, preferred_username: username, scope: scopes.join(' ') });
  session.bind(
    () => (status === 'authenticated' ? token : null),
    () => {},
  );

  const auth: AuthContextValue = {
    status,
    claims: status === 'authenticated' ? { roles, patientId: roles.includes('patient') ? patientId : undefined, username, scopes } : { roles: [] },
    signIn: vi.fn(),
    signOut: vi.fn(),
  };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });

  const result = render(
    <AuthContext.Provider value={auth}>
      <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
    </AuthContext.Provider>,
  );
  return Object.assign(result, { auth, token });
}
