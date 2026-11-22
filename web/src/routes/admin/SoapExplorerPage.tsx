import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import { SOAP_OPERATIONS, buildEnvelope, prettyXml, soapHeaders, type PasswordType, type SoapOperation, type SoapVersion } from './soapEnvelope';
import { rawExchange } from '@/api/rest/http';
import { ErrorNotice } from '@/components/ErrorNotice';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { Badge, PageHeader, Panel } from '@/components/ui/layout';
import { WireBlock } from '@/components/WireBlock';
import { endpoints } from '@/config';
import { t } from '@/i18n';
import { DEMO_PATIENTS } from '@/lib/demoData';

const DEFAULT_OPERATION: SoapOperation['name'] = 'verifierDroitsCNAM';

/**
 * Raw SOAP explorer: the administrator talks to the legacy CNAM service directly, with a full envelope
 * (WS-Security header included) and sees the untouched XML answer — or the SOAP fault.
 * The WS-Security password is typed for each session and kept in memory only.
 */
export function SoapExplorerPage() {
  const [version, setVersion] = useState<SoapVersion>('1.1');
  const [operationName, setOperationName] = useState<SoapOperation['name']>(DEFAULT_OPERATION);
  const [insured, setInsured] = useState(DEMO_PATIENTS[1]?.cnamIdentifier ?? '');
  const [username, setUsername] = useState('svc-gateway');
  const [password, setPassword] = useState('');
  const [passwordType, setPasswordType] = useState<PasswordType>('PasswordDigest');
  const [envelope, setEnvelope] = useState('');
  const [pretty, setPretty] = useState(false);

  const generate = useMutation({
    mutationFn: () => {
      const operation = SOAP_OPERATIONS.find((candidate) => candidate.name === operationName) ?? SOAP_OPERATIONS[0];
      if (!operation) throw new Error('No SOAP operation available');
      return buildEnvelope({ version, operation, identifiantUnique: insured, username, password, passwordType });
    },
    onSuccess: setEnvelope,
  });

  const send = useMutation({
    mutationFn: () =>
      rawExchange(version === '1.2' ? endpoints.soap12 : endpoints.soap, {
        method: 'POST',
        headers: soapHeaders(version, operationName),
        body: envelope,
      }),
  });

  const wsdl = useMutation({ mutationFn: () => rawExchange(endpoints.wsdl, { method: 'GET' }) });

  const response = send.data;
  const isFault = response ? /<(\w+:)?Fault[\s>]/.test(response.body) : false;

  return (
    <>
      <PageHeader title={t('admin.soap.title')} lead={t('admin.soap.lead')} />

      <div className="grid gap-6">
        <Panel title={t('admin.soap.compose')}>
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            <Field label={t('admin.soap.port')}>
              {(ids) => (
                <Select value={version} onChange={(event) => setVersion(event.target.value as SoapVersion)} {...ids}>
                  <option value="1.1">SOAP 1.1 — /soap/cnam</option>
                  <option value="1.2">SOAP 1.2 — /soap/cnam/soap12</option>
                </Select>
              )}
            </Field>
            <Field label={t('admin.soap.operation')}>
              {(ids) => (
                <Select value={operationName} onChange={(event) => setOperationName(event.target.value as SoapOperation['name'])} {...ids}>
                  {SOAP_OPERATIONS.map((operation) => (
                    <option key={operation.name} value={operation.name}>
                      {operation.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('admin.soap.insured')}>
              {(ids) => (
                <Select value={insured} onChange={(event) => setInsured(event.target.value)} {...ids}>
                  {DEMO_PATIENTS.map((patient) => (
                    <option key={patient.id} value={patient.cnamIdentifier}>
                      {patient.name} — {patient.cnamIdentifier}
                    </option>
                  ))}
                  <option value="0000000000">{t('admin.soap.unknownInsured')}</option>
                </Select>
              )}
            </Field>
            <Field label={t('admin.soap.username')}>{(ids) => <Input value={username} autoComplete="off" onChange={(event) => setUsername(event.target.value)} {...ids} />}</Field>
            <Field label={t('admin.soap.password')} hint={t('admin.soap.passwordHint')}>
              {(ids) => <Input type="password" value={password} autoComplete="off" onChange={(event) => setPassword(event.target.value)} {...ids} />}
            </Field>
            <Field label={t('admin.soap.passwordType')}>
              {(ids) => (
                <Select value={passwordType} onChange={(event) => setPasswordType(event.target.value as PasswordType)} {...ids}>
                  <option value="PasswordDigest">{t('admin.soap.digest')}</option>
                  <option value="PasswordText">{t('admin.soap.clearText')}</option>
                </Select>
              )}
            </Field>
          </div>
          <div className="mt-5 flex flex-wrap gap-3">
            <Button variant="secondary" disabled={generate.isPending} onClick={() => generate.mutate()}>
              {t('admin.soap.generate')}
            </Button>
            <Button variant="ghost" disabled={wsdl.isPending} onClick={() => wsdl.mutate()}>
              {t('admin.soap.showWsdl')}
            </Button>
          </div>
          {generate.isError ? <ErrorNotice className="mt-4" error={generate.error} /> : null}
        </Panel>

        <div className="grid gap-6 xl:grid-cols-2">
          <Panel
            title={t('admin.soap.request')}
            aside={<span className="font-mono text-xs text-ink-soft">POST {version === '1.2' ? '/soap/cnam/soap12' : '/soap/cnam'}</span>}
          >
            <Field label={t('admin.soap.envelope')} hint={t('admin.soap.envelopeHint')}>
              {(ids) => (
                <Textarea value={envelope} spellCheck={false} onChange={(event) => setEnvelope(event.target.value)} className="wire h-[26rem] resize-y" {...ids} />
              )}
            </Field>
            <Button className="mt-4" disabled={envelope.trim() === '' || send.isPending} onClick={() => send.mutate()}>
              {send.isPending ? t('admin.soap.sending') : t('admin.soap.send')}
            </Button>
          </Panel>

          <Panel
            title={t('admin.soap.response')}
            aside={
              response ? (
                <span className="flex flex-wrap items-center gap-2">
                  <Badge tone={isFault ? 'danger' : response.status < 300 ? 'ok' : 'warn'}>{isFault ? t('admin.soap.fault') : `HTTP ${response.status}`}</Badge>
                  <span className="tabular font-mono text-xs text-ink-soft">{t('admin.durationMs', { ms: response.durationMs })}</span>
                </span>
              ) : null
            }
          >
            {send.isError ? <ErrorNotice error={send.error} /> : null}
            {!response && !send.isError ? <p className="text-sm text-ink-soft">{t('admin.soap.noResponse')}</p> : null}
            {response ? (
              <>
                {/* The body is shown byte for byte as received; indentation is an opt-in view of the same text. */}
                <label className="mb-3 flex w-fit items-center gap-2 text-sm">
                  <input type="checkbox" checked={pretty} onChange={(event) => setPretty(event.target.checked)} className="accent-blouse" />
                  {t('admin.soap.pretty')}
                </label>
                <WireBlock
                  label={`HTTP ${response.status} ${response.statusText}`.trim()}
                  meta={response.contentType}
                  content={pretty ? prettyXml(response.body) : response.body}
                  maxHeight="28rem"
                />
              </>
            ) : null}
          </Panel>
        </div>

        {wsdl.isError ? <ErrorNotice error={wsdl.error} /> : null}
        {wsdl.data ? (
          <Panel title="WSDL" aside={<span className="font-mono text-xs text-ink-soft">GET /soap/cnam.wsdl</span>}>
            <WireBlock label={`HTTP ${wsdl.data.status}`} meta={wsdl.data.contentType} content={wsdl.data.body} maxHeight="28rem" />
          </Panel>
        ) : null}
      </div>
    </>
  );
}
