import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { SpaceGuard } from './SpaceGuard';
import { renderWithProviders } from '@/test/render';

const Secret = () => <p>Contenu réservé</p>;

describe('SpaceGuard', () => {
  it('shows the sign-in screen to anonymous visitors and starts the OIDC flow on demand', async () => {
    const { auth } = renderWithProviders(
      <SpaceGuard space="patient">
        <Secret />
      </SpaceGuard>,
      { status: 'anonymous' },
    );
    expect(screen.queryByText('Contenu réservé')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(auth.signIn).toHaveBeenCalledOnce();
  });

  it('waits while the session is being restored', () => {
    renderWithProviders(
      <SpaceGuard space="patient">
        <Secret />
      </SpaceGuard>,
      { status: 'loading' },
    );
    expect(screen.getByRole('status')).toHaveTextContent('Connexion en cours…');
    expect(screen.queryByText('Contenu réservé')).not.toBeInTheDocument();
  });

  it.each([
    ['patient', 'patient'],
    ['medecin', 'soignant'],
    ['infirmier', 'soignant'],
    ['admin', 'admin'],
  ] as const)('lets a %s into the %s space', (role, space) => {
    renderWithProviders(
      <SpaceGuard space={space}>
        <Secret />
      </SpaceGuard>,
      { roles: [role] },
    );
    expect(screen.getByText('Contenu réservé')).toBeInTheDocument();
  });

  it.each([
    ['patient', 'soignant', '/patient'],
    ['patient', 'admin', '/patient'],
    ['medecin', 'admin', '/soignant'],
    ['infirmier', 'patient', '/soignant'],
    ['admin', 'soignant', '/admin'],
  ] as const)('refuses a %s in the %s space and points back to %s', (role, space, home) => {
    renderWithProviders(
      <SpaceGuard space={space}>
        <Secret />
      </SpaceGuard>,
      { roles: [role], username: 'compte.demo' },
    );
    expect(screen.queryByText('Contenu réservé')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Cet espace ne vous est pas ouvert' })).toBeInTheDocument();
    expect(screen.getByText(/compte\.demo/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Revenir à mon espace' })).toHaveAttribute('href', home);
  });

  it('explains the situation to an account without any known role and offers to sign out', async () => {
    const { auth } = renderWithProviders(
      <SpaceGuard space="patient">
        <Secret />
      </SpaceGuard>,
      { roles: [] },
    );
    expect(screen.getByText(/aucun rôle reconnu/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Revenir à mon espace' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Se déconnecter' }));
    expect(auth.signOut).toHaveBeenCalledOnce();
  });
});
