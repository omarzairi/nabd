import { useMutation } from '@tanstack/react-query';
import { ArrowDown, ArrowRight } from 'lucide-react';
import { useEffect, useState } from 'react';

import { SOAP_OPERATIONS, buildEnvelope } from './soapEnvelope';
import { PRESTATION_TYPES, type PrestationType } from '@/api/rest/hub';
import { rawExchange } from '@/api/rest/http';
import { ErrorNotice } from '@/components/ErrorNotice';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/form';
import { Badge, PageHeader, Panel } from '@/components/ui/layout';
import { WireBlock, prettyJson } from '@/components/WireBlock';
import { endpoints } from '@/config';
import { t, tEnum } from '@/i18n';
import { DEMO_PATIENTS } from '@/lib/demoData';

const tryPrettyJson = (text: string): string => {
  try {
    return prettyJson(JSON.parse(text));
  } catch {
    return text;
  }
};

function Arrow() {
  return (
    <div className="grid place-items-center text-ink-soft" aria-hidden>
      <ArrowRight className="hidden size-6 xl:block" />
      <ArrowDown className="size-6 xl:hidden" />
    </div>
  );
}

/**
 * Message Translator at the edge: the client posts plain JSON to `/api/cnam-json/droits`; the gateway builds
 * the SOAP 1.1 envelope (with its own WS-Security account), calls the legacy service and maps the SOAP
 * answer back to JSON. The middle column is a reconstruction of what the gateway sends, for teaching.
 */
export function EdgeTranslationPage() {
  const [insured, setInsured] = useState(DEMO_PATIENTS[1]?.cnamIdentifier ?? '');
  const [prestation, setPrestation] = useState<PrestationType>('CONSULTATION');
  const [reconstruction, setReconstruction] = useState('');

  const request = { identifiantUnique: insured, typePrestation: prestation };
  const requestJson = prettyJson(request);

  useEffect(() => {
    let cancelled = false;
    const operation = SOAP_OPERATIONS[0];
    if (!operation) return;
    void buildEnvelope({
      version: '1.1',
      operation: { ...operation, body: (id, today) => operation.body(id, today).replace('CONSULTATION', prestation) },
      identifiantUnique: insured,
      username: 'svc-gateway',
      password: '••••••••',
      passwordType: 'PasswordText',
    }).then((xml) => {
      if (!cancelled) setReconstruction(xml);
    });
    return () => {
      cancelled = true;
    };
  }, [insured, prestation]);

  const send = useMutation({
    mutationFn: () =>
      rawExchange(endpoints.cnamJson, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(request),
      }),
  });
  const response = send.data;

  return (
    <>
      <PageHeader title={t('admin.edge.title')} lead={t('admin.edge.lead')} />

      <Panel className="mb-6">
        <div className="flex flex-wrap items-end gap-4">
          <Field label={t('admin.soap.insured')} className="w-72">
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
          <Field label={t('patient.coverage.prestation')} className="w-64">
            {(ids) => (
              <Select value={prestation} onChange={(event) => setPrestation(event.target.value as PrestationType)} {...ids}>
                {PRESTATION_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {tEnum('patient.coverage.prestations', type)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Button disabled={send.isPending} onClick={() => send.mutate()}>
            {send.isPending ? t('admin.soap.sending') : t('admin.edge.send')}
          </Button>
        </div>
      </Panel>

      {send.isError ? <ErrorNotice className="mb-6" error={send.error} /> : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_2rem_minmax(0,1.3fr)_2rem_minmax(0,1fr)]">
        <div>
          <h2 className="mb-2 text-base font-semibold">{t('admin.edge.step1')}</h2>
          <WireBlock label="JSON" meta="POST /api/cnam-json/droits" content={requestJson} />
        </div>
        <Arrow />
        <div>
          <h2 className="mb-2 text-base font-semibold">{t('admin.edge.step2')}</h2>
          <WireBlock label="SOAP 1.1" meta="POST /ws/cnam" content={reconstruction} />
          <p className="mt-2 text-xs text-ink-soft">{t('admin.edge.reconstructionNote')}</p>
        </div>
        <Arrow />
        <div>
          <h2 className="mb-2 flex flex-wrap items-center gap-2 text-base font-semibold">
            {t('admin.edge.step3')}
            {response ? <Badge tone={response.status < 300 ? 'ok' : 'warn'}>HTTP {response.status}</Badge> : null}
          </h2>
          {response ? (
            <>
              <WireBlock label="JSON" meta={response.contentType} content={tryPrettyJson(response.body)} />
              <p className="tabular mt-2 font-mono text-xs text-ink-soft">{t('admin.durationMs', { ms: response.durationMs })}</p>
            </>
          ) : (
            <p className="border border-dashed border-line-strong px-4 py-6 text-sm text-ink-soft">{t('admin.edge.noResponse')}</p>
          )}
        </div>
      </div>
    </>
  );
}
