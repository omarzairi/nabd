import { describe, expect, it } from 'vitest';

import { SOAP_OPERATIONS, buildEnvelope, passwordDigest, prettyXml, soapHeaders } from './soapEnvelope';

const operation = (name: string) => {
  const found = SOAP_OPERATIONS.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`unknown operation ${name}`);
  return found;
};

describe('passwordDigest', () => {
  it('implements Base64(SHA-1(nonce + created + password)) from the UsernameToken profile', async () => {
    // Reference vector computed independently: sha1("\x01\x02\x03" + "2026-11-17T09:15:00Z" + "secret").
    const digest = await passwordDigest(new Uint8Array([1, 2, 3]), '2026-11-17T09:15:00Z', 'secret');
    const expected = await crypto.subtle.digest(
      'SHA-1',
      new Uint8Array([1, 2, 3, ...new TextEncoder().encode('2026-11-17T09:15:00Zsecret')]),
    );
    expect(digest).toBe(btoa(String.fromCharCode(...new Uint8Array(expected))));
    expect(digest).toHaveLength(28);
  });
});

describe('buildEnvelope', () => {
  const base = {
    operation: operation('verifierDroitsCNAM'),
    identifiantUnique: '1987654302',
    username: 'svc-gateway',
    password: 'p&ss<word>',
    now: new Date('2026-11-17T09:15:00.250Z'),
    nonce: new Uint8Array(16).fill(7),
  };

  it('builds a well-formed SOAP 1.1 envelope with a WS-Security header and the request body', async () => {
    const xml = await buildEnvelope({ ...base, version: '1.1', passwordType: 'PasswordText' });
    const document = new DOMParser().parseFromString(xml, 'application/xml');
    expect(document.querySelector('parsererror')).toBeNull();
    expect(document.documentElement.namespaceURI).toBe('http://schemas.xmlsoap.org/soap/envelope/');
    expect(xml).toContain('<wsu:Created>2026-11-17T09:15:00Z</wsu:Created>');
    expect(xml).toContain('<wsu:Expires>2026-11-17T09:20:00Z</wsu:Expires>');
    expect(xml).toContain('<wsse:Username>svc-gateway</wsse:Username>');
    expect(xml).toContain('<cnam:identifiantUnique>1987654302</cnam:identifiantUnique>');
    expect(xml).toContain('<cnam:dateSoins>2026-11-17</cnam:dateSoins>');
  });

  it('escapes a clear-text password', async () => {
    const xml = await buildEnvelope({ ...base, version: '1.1', passwordType: 'PasswordText' });
    expect(xml).toContain('#PasswordText">p&amp;ss&lt;word&gt;</wsse:Password>');
  });

  it('never writes the password itself when the digest form is chosen', async () => {
    const xml = await buildEnvelope({ ...base, version: '1.1', passwordType: 'PasswordDigest' });
    expect(xml).toContain('#PasswordDigest">');
    expect(xml).not.toContain('p&amp;ss');
    expect(xml).toContain(await passwordDigest(base.nonce, '2026-11-17T09:15:00Z', base.password));
  });

  it('uses the SOAP 1.2 namespace for the SOAP 1.2 port', async () => {
    const xml = await buildEnvelope({ ...base, version: '1.2', passwordType: 'PasswordDigest' });
    expect(xml).toContain('xmlns:soapenv="http://www.w3.org/2003/05/soap-envelope"');
  });

  it('writes the requested kind of care into the body, escaped, and defaults to a consultation', async () => {
    const radiology = await buildEnvelope({ ...base, typePrestation: 'RADIOLOGIE', version: '1.1', passwordType: 'PasswordText' });
    expect(radiology).toContain('<cnam:typePrestation>RADIOLOGIE</cnam:typePrestation>');
    expect(radiology).not.toContain('CONSULTATION');
    const hostile = await buildEnvelope({ ...base, typePrestation: '<a/>', version: '1.1', passwordType: 'PasswordText' });
    expect(hostile).toContain('<cnam:typePrestation>&lt;a/&gt;</cnam:typePrestation>');
    const byDefault = await buildEnvelope({ ...base, version: '1.1', passwordType: 'PasswordText' });
    expect(byDefault).toContain('<cnam:typePrestation>CONSULTATION</cnam:typePrestation>');
  });

  it('escapes the insured identifier so it cannot inject markup', async () => {
    const xml = await buildEnvelope({ ...base, identifiantUnique: '<x/>', version: '1.1', passwordType: 'PasswordText' });
    expect(xml).toContain('<cnam:identifiantUnique>&lt;x/&gt;</cnam:identifiantUnique>');
  });
});

describe('soapHeaders', () => {
  it('sends SOAPAction for SOAP 1.1 and the action parameter for SOAP 1.2', () => {
    expect(soapHeaders('1.1', 'consulterHistorique')).toEqual({
      'Content-Type': 'text/xml; charset=utf-8',
      SOAPAction: '"http://nabd.tn/cnam/v1/consulterHistorique"',
    });
    expect(soapHeaders('1.2', 'consulterHistorique')['Content-Type']).toBe(
      'application/soap+xml; charset=utf-8; action="http://nabd.tn/cnam/v1/consulterHistorique"',
    );
  });
});

describe('prettyXml', () => {
  it('indents nested elements', () => {
    expect(prettyXml('<a><b>1</b><c><d/></c></a>')).toBe('<a>\n  <b>1</b>\n  <c>\n    <d/>\n  </c>\n</a>');
  });

  it('returns non-XML text unchanged', () => {
    expect(prettyXml('upstream connect error')).toBe('upstream connect error');
    expect(prettyXml('<a><b></a>')).toBe('<a><b></a>');
  });
});
