import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';

import { SoapExplorerPage } from './SoapExplorerPage';
import { renderWithProviders } from '@/test/render';
import { GATEWAY, server } from '@/test/server';

// Deliberately irregular: comment, CDATA, odd spacing — everything a re-serialisation would lose.
const RAW = `<?xml version="1.0"?><!-- trace 42 --><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><r   a='1'><![CDATA[x < y]]></r></soapenv:Body></soapenv:Envelope>`;

describe('SoapExplorerPage', () => {
  it('posts the generated envelope and shows the response body untouched, with indentation as an option', async () => {
    let posted: { body: string; action: string | null } | undefined;
    server.use(
      http.post(`${GATEWAY}/soap/cnam`, async ({ request }) => {
        posted = { body: await request.text(), action: request.headers.get('SOAPAction') };
        return new HttpResponse(RAW, { headers: { 'Content-Type': 'text/xml; charset=utf-8' } });
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<SoapExplorerPage />, { roles: ['admin'] });

    await user.type(screen.getByLabelText('Mot de passe WS-Security'), 'secret');
    await user.click(screen.getByRole('button', { name: 'Générer l’enveloppe' }));
    const envelope = await screen.findByLabelText('Enveloppe SOAP');
    await screen.findByDisplayValue(/<wsse:Username>svc-gateway<\/wsse:Username>/);
    await user.click(screen.getByRole('button', { name: 'Envoyer la requête' }));

    const response = await screen.findByLabelText(/^HTTP 200/);
    expect(response.textContent).toBe(RAW);
    expect(posted?.action).toBe('"http://nabd.tn/cnam/v1/verifierDroitsCNAM"');
    expect(posted?.body).toBe((envelope as HTMLTextAreaElement).value);
    expect(posted?.body).not.toContain('secret');

    await user.click(screen.getByRole('checkbox', { name: /Indenter le XML/ }));
    expect(screen.getByLabelText(/^HTTP 200/).textContent).toContain('\n  <soapenv:Body>');

    await user.click(screen.getByRole('checkbox', { name: /Indenter le XML/ }));
    expect(screen.getByLabelText(/^HTTP 200/).textContent).toBe(RAW);
  });
});
