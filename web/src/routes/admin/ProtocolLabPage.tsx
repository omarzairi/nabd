import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import { prettyXml } from './soapEnvelope';
import { hub, type MessageType, type SourceContentType, type TranslateResponse } from '@/api/rest/hub';
import { ErrorNotice } from '@/components/ErrorNotice';
import { Button } from '@/components/ui/button';
import { Field, Select, Textarea } from '@/components/ui/form';
import { PageHeader, Panel } from '@/components/ui/layout';
import { WireBlock, prettyJson } from '@/components/WireBlock';
import { t, tEnum, type MessageKey } from '@/i18n';

interface Sample {
  label: MessageKey;
  messageType: MessageType;
  sourceContentType: SourceContentType;
  payload: string;
}

/** Sample messages taken from the contracts (OpenAPI example, WSDL examples) — fictitious patients. */
const SAMPLES: readonly Sample[] = [
  {
    label: 'admin.lab.sampleCoverageJson',
    messageType: 'CHECK_COVERAGE_REQUEST',
    sourceContentType: 'application/json',
    payload: prettyJson({
      patientId: '0190a000-0000-7000-8000-000000000002',
      careDate: '2026-11-17',
      providerCode: 'CNV-ETB-0001',
      prestationType: 'CONSULTATION',
      beneficiaryRole: 'INSURED',
    }),
  },
  {
    label: 'admin.lab.sampleCoverageXml',
    messageType: 'CHECK_COVERAGE_REQUEST',
    sourceContentType: 'application/xml',
    payload: `<verifierDroitsCNAM xmlns="http://nabd.tn/cnam/v1">
  <identifiantUnique>1987654302</identifiantUnique>
  <qualite>ASSURE_SOCIAL</qualite>
  <rang>0</rang>
  <dateSoins>2026-11-17</dateSoins>
  <codeConventionnel>CNV-ETB-0001</codeConventionnel>
  <typePrestation>CONSULTATION</typePrestation>
</verifierDroitsCNAM>`,
  },
  {
    label: 'admin.lab.sampleRecordXml',
    messageType: 'GET_PATIENT_RECORD_REQUEST',
    sourceContentType: 'application/xml',
    payload: `<consulterDossierPatient xmlns="http://nabd.tn/cnam/v1">
  <identifiantUnique>1987654301</identifiantUnique>
</consulterDossierPatient>`,
  },
  {
    label: 'admin.lab.sampleHistoryXml',
    messageType: 'GET_CERTIFIED_HISTORY_REQUEST',
    sourceContentType: 'application/xml',
    payload: `<consulterHistorique xmlns="http://nabd.tn/cnam/v1">
  <identifiantUnique>1987654303</identifiantUnique>
  <dateDebut>2026-01-01</dateDebut>
  <dateFin>2026-11-17</dateFin>
</consulterHistorique>`,
  },
];

const MESSAGE_TYPES: readonly MessageType[] = [
  'CHECK_COVERAGE_REQUEST',
  'CHECK_COVERAGE_RESPONSE',
  'ISSUE_CARE_SHEET_REQUEST',
  'ISSUE_CARE_SHEET_RESPONSE',
  'GET_CERTIFIED_HISTORY_REQUEST',
  'GET_CERTIFIED_HISTORY_RESPONSE',
  'COMPARE_PRESTATIONS_REQUEST',
  'COMPARE_PRESTATIONS_RESPONSE',
  'GET_PATIENT_RECORD_REQUEST',
  'GET_PATIENT_RECORD_RESPONSE',
];

const CONTENT_TYPES: readonly SourceContentType[] = [
  'application/json',
  'application/xml',
  'application/soap+xml',
  'application/fhir+json',
  'application/x-protobuf',
];

/**
 * Protocol Translation Lab: one business message, shown in every representation the platform speaks —
 * SOAP envelope, bare XML, canonical JSON, FHIR R5 and Protobuf — with the Enterprise Integration Patterns
 * the hub applied, in order. A pure operation: nothing is sent to the CNAM.
 */
export function ProtocolLabPage() {
  const first = SAMPLES[0];
  const [messageType, setMessageType] = useState<MessageType>(first?.messageType ?? 'CHECK_COVERAGE_REQUEST');
  const [sourceContentType, setSourceContentType] = useState<SourceContentType>(first?.sourceContentType ?? 'application/json');
  const [payload, setPayload] = useState(first?.payload ?? '');

  const translate = useMutation({ mutationFn: () => hub.translate({ messageType, sourceContentType, payload }) });

  const load = (sample: Sample): void => {
    setMessageType(sample.messageType);
    setSourceContentType(sample.sourceContentType);
    setPayload(sample.payload);
    translate.reset();
  };

  return (
    <>
      <PageHeader title={t('admin.lab.title')} lead={t('admin.lab.lead')} />

      <Panel title={t('admin.lab.source')} className="mb-6">
        <div className="mb-5">
          <p className="text-xs font-medium">{t('admin.lab.samples')}</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {SAMPLES.map((sample) => (
              <li key={sample.label}>
                <Button variant="secondary" size="sm" onClick={() => load(sample)}>
                  {t(sample.label)}
                </Button>
              </li>
            ))}
          </ul>
        </div>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <div className="grid content-start gap-5">
            <Field label={t('admin.lab.messageType')}>
              {(ids) => (
                <Select value={messageType} onChange={(event) => setMessageType(event.target.value as MessageType)} {...ids}>
                  {MESSAGE_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {tEnum('enums.messageType', type)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('admin.lab.contentType')} hint={sourceContentType === 'application/x-protobuf' ? t('admin.lab.protobufHint') : undefined}>
              {(ids) => (
                <Select value={sourceContentType} onChange={(event) => setSourceContentType(event.target.value as SourceContentType)} className="font-mono" {...ids}>
                  {CONTENT_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div>
              <Button disabled={payload.trim() === '' || translate.isPending} onClick={() => translate.mutate()}>
                {translate.isPending ? t('admin.lab.translating') : t('admin.lab.translate')}
              </Button>
            </div>
          </div>
          <Field label={t('admin.lab.payload')}>
            {(ids) => <Textarea value={payload} spellCheck={false} onChange={(event) => setPayload(event.target.value)} className="wire h-56 resize-y" {...ids} />}
          </Field>
        </div>
        {translate.isError ? <ErrorNotice className="mt-5" error={translate.error} /> : null}
      </Panel>

      {translate.data ? <Translation result={translate.data} /> : null}
    </>
  );
}

function Translation({ result }: { result: TranslateResponse }) {
  const { representations } = result;
  return (
    <section aria-label={t('admin.lab.result')} className="grid gap-6">
      <Panel
        title={t('admin.lab.patterns')}
        aside={result.durationMs !== undefined ? <span className="tabular font-mono text-xs text-ink-soft">{t('admin.durationMs', { ms: result.durationMs })}</span> : null}
      >
        {/* The order is meaningful: it is the pipeline the message went through. */}
        <ol className="grid gap-x-8 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
          {result.patterns.map((pattern, index) => (
            <li key={`${pattern.name}-${index}`} className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-2 text-sm">
              <span className="tabular font-display text-lg leading-tight font-semibold text-blouse">{index + 1}</span>
              <span>
                <span className="font-medium">{tEnum('enums.pattern', pattern.name)}</span>
                <span className="block text-ink-soft">{pattern.description}</span>
              </span>
            </li>
          ))}
        </ol>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        <WireBlock label="SOAP" meta="application/soap+xml" content={prettyXml(representations.soapXml)} />
        <WireBlock label="XML" meta="application/xml" content={prettyXml(representations.xml)} />
        <WireBlock label={t('admin.lab.canonicalJson')} meta="application/json" content={prettyJson(representations.json)} />
        <WireBlock label={`FHIR R5 ${representations.fhirJson.resourceType}`} meta="application/fhir+json" content={prettyJson(representations.fhirJson)} />
        <WireBlock label="Protobuf" meta={representations.protobuf.messageName} content={prettyJson(representations.protobuf.json)} />
        <WireBlock label={t('admin.lab.protobufBinary')} meta={t('admin.lab.bytes', { count: base64Bytes(representations.protobuf.base64) })} content={wrap(representations.protobuf.base64, 64)} />
      </div>
    </section>
  );
}

/** Decoded size of a base64 string — shows how compact the binary encoding is next to XML and JSON. */
const base64Bytes = (base64: string): number => Math.floor((base64.replace(/=+$/, '').length * 3) / 4);

const wrap = (text: string, width: number): string => text.match(new RegExp(`.{1,${width}}`, 'g'))?.join('\n') ?? text;
