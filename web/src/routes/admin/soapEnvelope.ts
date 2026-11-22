/**
 * Builds complete SOAP envelopes for the raw SOAP explorer: the legacy CNAM service requires a WS-Security
 * header (UsernameToken + Timestamp) that the administrator's browser assembles itself, so the whole
 * exchange is visible on screen.
 */
export type SoapVersion = '1.1' | '1.2';
export type PasswordType = 'PasswordDigest' | 'PasswordText';

const NS = {
  soap11: 'http://schemas.xmlsoap.org/soap/envelope/',
  soap12: 'http://www.w3.org/2003/05/soap-envelope',
  wsse: 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd',
  wsu: 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd',
  cnam: 'http://nabd.tn/cnam/v1',
} as const;

const PASSWORD_TYPE_URI = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#';
const BASE64_ENCODING = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary';

export interface SoapOperation {
  /** Local name of the request element, also the last segment of the SOAPAction. */
  name: 'verifierDroitsCNAM' | 'consulterDossierPatient' | 'consulterHistorique' | 'comparerPrisesEnCharge';
  /** Body of the request element (children in the `cnam` namespace), for a given insured person and kind of care. */
  body: (identifiantUnique: string, today: string, typePrestation: string) => string;
}

/** Read-only operations of the CNAM WSDL. `emettreFeuilleDeSoins` is left out on purpose: it has side effects. */
export const SOAP_OPERATIONS: readonly SoapOperation[] = [
  {
    name: 'verifierDroitsCNAM',
    body: (id, today, typePrestation) =>
      `<cnam:identifiantUnique>${id}</cnam:identifiantUnique>
      <cnam:qualite>ASSURE_SOCIAL</cnam:qualite>
      <cnam:rang>0</cnam:rang>
      <cnam:dateSoins>${today}</cnam:dateSoins>
      <cnam:codeConventionnel>CNV-ETB-0001</cnam:codeConventionnel>
      <cnam:typePrestation>${typePrestation}</cnam:typePrestation>`,
  },
  { name: 'consulterDossierPatient', body: (id) => `<cnam:identifiantUnique>${id}</cnam:identifiantUnique>` },
  {
    name: 'consulterHistorique',
    body: (id, today) =>
      `<cnam:identifiantUnique>${id}</cnam:identifiantUnique>
      <cnam:dateDebut>${today.slice(0, 4)}-01-01</cnam:dateDebut>
      <cnam:dateFin>${today}</cnam:dateFin>`,
  },
  {
    name: 'comparerPrisesEnCharge',
    body: (id) =>
      `<cnam:identifiantUnique>${id}</cnam:identifiantUnique>
      <cnam:prestationA>
        <cnam:libelle>Consultation spécialisée (maladie ordinaire)</cnam:libelle>
        <cnam:typePrestation>CONSULTATION</cnam:typePrestation>
        <cnam:lettreCle>Cs</cnam:lettreCle>
        <cnam:coefficient>1</cnam:coefficient>
        <cnam:montantFacture>45000</cnam:montantFacture>
      </cnam:prestationA>
      <cnam:prestationB>
        <cnam:libelle>Consultation spécialisée (suivi d'une APCI)</cnam:libelle>
        <cnam:typePrestation>CONSULTATION</cnam:typePrestation>
        <cnam:lettreCle>Cs</cnam:lettreCle>
        <cnam:coefficient>1</cnam:coefficient>
        <cnam:montantFacture>45000</cnam:montantFacture>
        <cnam:lieAPCI>true</cnam:lieAPCI>
      </cnam:prestationB>`,
  },
];

export const soapAction = (operation: SoapOperation['name']): string => `${NS.cnam}/${operation}`;

export const escapeXml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const toBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

/** WS-Security UsernameToken Profile 1.0: `Base64(SHA-1(nonce + created + password))`. */
export async function passwordDigest(nonce: Uint8Array, created: string, password: string): Promise<string> {
  const encoder = new TextEncoder();
  const createdBytes = encoder.encode(created);
  const passwordBytes = encoder.encode(password);
  const input = new Uint8Array(nonce.length + createdBytes.length + passwordBytes.length);
  input.set(nonce, 0);
  input.set(createdBytes, nonce.length);
  input.set(passwordBytes, nonce.length + createdBytes.length);
  return toBase64(new Uint8Array(await crypto.subtle.digest('SHA-1', input)));
}

export interface EnvelopeOptions {
  version: SoapVersion;
  operation: SoapOperation;
  identifiantUnique: string;
  /** `typePrestation` of `verifierDroitsCNAM`; defaults to a consultation. */
  typePrestation?: string;
  username: string;
  password: string;
  passwordType: PasswordType;
  /** Injected for tests; defaults to the current time and a random 16-byte nonce. */
  now?: Date;
  nonce?: Uint8Array;
}

const isoSeconds = (date: Date): string => `${date.toISOString().slice(0, 19)}Z`;

/** Assembles the full envelope: WS-Security header (Timestamp valid 5 minutes + UsernameToken) and request body. */
export async function buildEnvelope(options: EnvelopeOptions): Promise<string> {
  const now = options.now ?? new Date();
  const nonce = options.nonce ?? crypto.getRandomValues(new Uint8Array(16));
  const created = isoSeconds(now);
  const expires = isoSeconds(new Date(now.getTime() + 300_000));
  const secret =
    options.passwordType === 'PasswordDigest' ? await passwordDigest(nonce, created, options.password) : escapeXml(options.password);
  const soapNs = options.version === '1.2' ? NS.soap12 : NS.soap11;
  const body = options.operation.body(escapeXml(options.identifiantUnique), created.slice(0, 10), escapeXml(options.typePrestation ?? 'CONSULTATION'));

  return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="${soapNs}" xmlns:wsse="${NS.wsse}" xmlns:wsu="${NS.wsu}" xmlns:cnam="${NS.cnam}">
  <soapenv:Header>
    <wsse:Security soapenv:mustUnderstand="1">
      <wsu:Timestamp wsu:Id="TS-1">
        <wsu:Created>${created}</wsu:Created>
        <wsu:Expires>${expires}</wsu:Expires>
      </wsu:Timestamp>
      <wsse:UsernameToken wsu:Id="UT-1">
        <wsse:Username>${escapeXml(options.username)}</wsse:Username>
        <wsse:Password Type="${PASSWORD_TYPE_URI}${options.passwordType}">${secret}</wsse:Password>
        <wsse:Nonce EncodingType="${BASE64_ENCODING}">${toBase64(nonce)}</wsse:Nonce>
        <wsu:Created>${created}</wsu:Created>
      </wsse:UsernameToken>
    </wsse:Security>
  </soapenv:Header>
  <soapenv:Body>
    <cnam:${options.operation.name}>
      ${body}
    </cnam:${options.operation.name}>
  </soapenv:Body>
</soapenv:Envelope>
`;
}

/** HTTP headers of a SOAP call: SOAP 1.1 carries the action in `SOAPAction`, SOAP 1.2 in the media type. */
export function soapHeaders(version: SoapVersion, operation: SoapOperation['name']): Record<string, string> {
  return version === '1.2'
    ? { 'Content-Type': `application/soap+xml; charset=utf-8; action="${soapAction(operation)}"` }
    : { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"${soapAction(operation)}"` };
}

/** Re-indents an XML document for display. Text that is not well-formed XML is returned unchanged. */
export function prettyXml(xml: string): string {
  const trimmed = xml.trim();
  if (!trimmed.startsWith('<')) return xml;
  const document = new DOMParser().parseFromString(trimmed, 'application/xml');
  if (document.querySelector('parsererror')) return xml;

  const lines: string[] = [];
  const walk = (node: Element, depth: number): void => {
    const pad = '  '.repeat(depth);
    const attributes = [...node.attributes].map((attribute) => ` ${attribute.name}="${escapeXml(attribute.value)}"`).join('');
    const elements = [...node.children];
    const text = elements.length === 0 ? node.textContent.trim() : '';
    if (elements.length === 0) {
      lines.push(text === '' ? `${pad}<${node.tagName}${attributes}/>` : `${pad}<${node.tagName}${attributes}>${escapeXml(text)}</${node.tagName}>`);
      return;
    }
    lines.push(`${pad}<${node.tagName}${attributes}>`);
    for (const child of elements) walk(child, depth + 1);
    lines.push(`${pad}</${node.tagName}>`);
  };
  walk(document.documentElement, 0);
  return lines.join('\n');
}
