import { createContext, useContext } from 'react';

import type { AccessClaims } from './roles';

export type AuthStatus = 'loading' | 'anonymous' | 'authenticated' | 'error';

export interface AuthContextValue {
  status: AuthStatus;
  claims: AccessClaims;
  /** Set when the sign-in callback failed. */
  error?: unknown;
  /** Starts the Authorization Code + PKCE flow; comes back to `returnTo` (defaults to the current URL). */
  signIn: (returnTo?: string) => void;
  signOut: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}

/** Patient id of the signed-in patient. Only call inside the patient space, where the guard ensures it exists. */
export function usePatientId(): string {
  const { claims } = useAuth();
  if (!claims.patientId) throw new Error('The access token carries no patient_id claim');
  return claims.patientId;
}
