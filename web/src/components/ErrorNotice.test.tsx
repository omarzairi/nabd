import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ErrorNotice } from './ErrorNotice';
import { errorFromGraphQL, errorFromGrpc, errorFromResponse } from '@/api/problem';

const problem = (body: unknown, status: number, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/problem+json', ...headers } });

describe('ErrorNotice', () => {
  it('renders an RFC 9457 problem in French with its detail, field errors, code and trace id', async () => {
    const error = await errorFromResponse(
      problem(
        {
          type: 'https://nabd.tn/problems/validation',
          title: 'Bad Request',
          status: 400,
          detail: 'Le corps de la requête est invalide.',
          code: 'VALIDATION_FAILED',
          traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
          errors: [{ field: 'emergencyContact.phone', message: 'Format international attendu.' }],
        },
        400,
      ),
    );
    render(<ErrorNotice error={error} />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('La demande est invalide');
    expect(alert).not.toHaveTextContent('Bad Request');
    expect(alert).toHaveTextContent('Le corps de la requête est invalide.');
    expect(alert).toHaveTextContent('emergencyContact.phone');
    expect(alert).toHaveTextContent('Format international attendu.');
    expect(alert).toHaveTextContent('Code VALIDATION_FAILED');
    expect(alert).toHaveTextContent('Identifiant de trace 4bf92f3577b34da6a3ce929d0e0e4736');
  });

  it('tells when to retry after a 429', async () => {
    const error = await errorFromResponse(problem({ type: 'about:blank', title: 'Too Many Requests', status: 429 }, 429, { 'Retry-After': '30' }));
    render(<ErrorNotice error={error} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Trop de demandes en peu de temps');
    expect(screen.getByRole('alert')).toHaveTextContent('Nouvel essai possible dans 30 s.');
  });

  it('renders a GraphQL error from its extensions.code', () => {
    render(<ErrorNotice error={errorFromGraphQL({ graphQLErrors: [{ message: 'role MEDECIN required', extensions: { code: 'FORBIDDEN' } }] })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Accès refusé');
    expect(screen.getByRole('alert')).toHaveTextContent('Code FORBIDDEN');
  });

  it('renders a gRPC status', () => {
    render(<ErrorNotice error={errorFromGrpc({ code: 14, rawMessage: 'no healthy upstream' })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Le flux temps réel est indisponible');
    expect(screen.getByRole('alert')).toHaveTextContent('Code UNAVAILABLE');
  });

  it('offers a retry when the caller provides one', async () => {
    const onRetry = vi.fn();
    render(<ErrorNotice error={new TypeError('Failed to fetch')} onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('La passerelle est injoignable');
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
