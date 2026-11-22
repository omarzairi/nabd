import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { User, UserManager } from 'oidc-client-ts';
import { describe, expect, it, vi } from 'vitest';

import { useAuth } from './AuthContext';
import { AuthProvider } from './AuthProvider';
import { session } from './session';
import { SignInScreen } from './SignInScreen';
import { fakeAccessToken } from '@/test/tokens';

const user = (expired: boolean, roles = ['medecin']): User =>
  ({ expired, access_token: fakeAccessToken({ realm_access: { roles }, preferred_username: 'dr.belhadj' }), state: undefined }) as unknown as User;

function fakeManager(overrides: Partial<Record<'getUser' | 'signinSilent', () => Promise<User | null>>> = {}) {
  const noop = vi.fn();
  const manager = {
    getUser: vi.fn(overrides.getUser ?? (() => Promise.resolve(null))),
    signinSilent: vi.fn(overrides.signinSilent ?? (() => Promise.resolve(null))),
    removeUser: vi.fn(() => Promise.resolve()),
    signinRedirect: vi.fn(() => Promise.resolve()),
    signoutRedirect: vi.fn(() => Promise.resolve()),
    signinRedirectCallback: vi.fn(),
    events: {
      addUserLoaded: noop,
      addUserUnloaded: noop,
      addAccessTokenExpired: noop,
      addSilentRenewError: noop,
      removeUserLoaded: noop,
      removeUserUnloaded: noop,
      removeAccessTokenExpired: noop,
      removeSilentRenewError: noop,
    },
  };
  return manager;
}

function Probe() {
  const auth = useAuth();
  return (
    <div>
      <p data-testid="status">{auth.status}</p>
      <p data-testid="roles">{auth.claims.roles.join(',')}</p>
      <button onClick={() => auth.signIn('/patient/assistant')}>plain</button>
      <button onClick={() => auth.signIn('/patient/assistant', { delegateAi: true })}>delegate</button>
    </div>
  );
}

const mount = (manager: ReturnType<typeof fakeManager>) =>
  render(
    <AuthProvider userManager={manager as unknown as UserManager}>
      <Probe />
    </AuthProvider>,
  );

describe('AuthProvider', () => {
  it('restores a valid stored session', async () => {
    const manager = fakeManager({ getUser: () => Promise.resolve(user(false)) });
    mount(manager);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('authenticated'));
    expect(screen.getByTestId('roles')).toHaveTextContent('medecin');
    expect(manager.signinSilent).not.toHaveBeenCalled();
    expect(session.accessToken()).not.toBeNull();
  });

  it('renews an expired stored session silently before treating the person as anonymous', async () => {
    const manager = fakeManager({ getUser: () => Promise.resolve(user(true)), signinSilent: () => Promise.resolve(user(false)) });
    mount(manager);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('authenticated'));
    expect(manager.signinSilent).toHaveBeenCalledOnce();
    expect(manager.removeUser).not.toHaveBeenCalled();
  });

  it('forgets the stored session when the silent renewal fails', async () => {
    const manager = fakeManager({ getUser: () => Promise.resolve(user(true)), signinSilent: () => Promise.reject(new Error('invalid_grant')) });
    mount(manager);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('anonymous'));
    expect(manager.removeUser).toHaveBeenCalledOnce();
    expect(session.accessToken()).toBeNull();
  });

  it('removes the stored user when an API answers 401 (REST, GraphQL, SSE, gRPC share this handler)', async () => {
    const manager = fakeManager({ getUser: () => Promise.resolve(user(false)) });
    mount(manager);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('authenticated'));

    act(() => session.notifyUnauthorized());

    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('anonymous'));
    expect(manager.removeUser).toHaveBeenCalledOnce();
    expect(session.accessToken()).toBeNull();
  });

  it('asks for the delegate-ai scope only when explicitly requested', async () => {
    const manager = fakeManager();
    mount(manager);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('anonymous'));

    await userEvent.click(screen.getByRole('button', { name: 'plain' }));
    expect(manager.signinRedirect).toHaveBeenLastCalledWith({ state: { returnTo: '/patient/assistant' }, scope: 'openid profile email' });

    await userEvent.click(screen.getByRole('button', { name: 'delegate' }));
    expect(manager.signinRedirect).toHaveBeenLastCalledWith({ state: { returnTo: '/patient/assistant' }, scope: 'openid profile email delegate-ai' });
  });
});

describe('SignInScreen demo accounts', () => {
  const show = (accounts?: { role: string; username: string; password: string }[]) =>
    render(
      <AuthProvider userManager={fakeManager() as unknown as UserManager}>
        <SignInScreen demoAccounts={accounts} />
      </AuthProvider>,
    );

  it('shows no account and no password unless the runtime configuration provides them', () => {
    show([]);
    expect(screen.queryByText('Comptes de démonstration')).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('nabd-demo-2026');
  });

  it('lists the accounts published by /config.js in demo mode', () => {
    show([{ role: 'medecin', username: 'dr.belhadj', password: 'nabd-demo-2026' }]);
    expect(screen.getByText('Comptes de démonstration')).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /Médecin dr\.belhadj nabd-demo-2026/ })).toBeInTheDocument();
  });
});
