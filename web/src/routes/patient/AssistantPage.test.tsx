import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';

import { AssistantPage } from './AssistantPage';
import { renderWithProviders } from '@/test/render';
import { GATEWAY, server } from '@/test/server';

describe('AssistantPage', () => {
  it('asks the patient to activate the assistant while the token lacks the delegation scope', async () => {
    const { auth } = renderWithProviders(<AssistantPage />, { scopes: ['openid', 'profile'] });
    expect(screen.queryByLabelText('Votre message')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Activer l’assistant' }));
    expect(auth.signIn).toHaveBeenCalledWith(undefined, { delegateAi: true });
  });

  it('opens the conversation once the delegation scope is granted', async () => {
    let sent: unknown;
    server.use(
      http.post(`${GATEWAY}/api/ai/v1/assistant/messages`, async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({
          conversationId: '0190a000-0000-7000-8009-000000000001',
          reply: { role: 'assistant', content: 'Votre prochain rendez-vous est mardi à 9 h.', createdAt: '2026-11-17T10:00:00Z' },
          toolCalls: [{ tool: 'find_available_slots', status: 'SUCCEEDED', summary: '2 créneaux' }],
          generatedBy: 'RULES',
          disclaimer: 'L’assistant ne remplace pas un avis médical.',
        });
      }),
    );
    renderWithProviders(<AssistantPage />, { scopes: ['openid', 'delegate-ai'] });

    await userEvent.type(screen.getByLabelText('Votre message'), 'Quand est mon prochain rendez-vous ?');
    await userEvent.click(screen.getByRole('button', { name: 'Envoyer' }));

    expect(await screen.findByText('Votre prochain rendez-vous est mardi à 9 h.')).toBeInTheDocument();
    expect(sent).toEqual({ message: 'Quand est mon prochain rendez-vous ?' });
    expect(screen.getByText('Rédigée par règles')).toBeInTheDocument();
    expect(screen.getByText(/recherche de créneaux libres — 2 créneaux/)).toBeInTheDocument();
  });
});
