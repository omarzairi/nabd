import { useEffect, useRef, useState } from 'react';
import 'bpmn-js/dist/assets/diagram-js.css';

import {
  placeholderBpmnXml,
  stepMarkers,
  syncMarkers,
  type ElementLookup,
  type InterventionStep,
  type MarkerCanvas,
  type StepMarker,
  type StepState,
} from './highlight';
import { Spinner } from '@/components/ui/layout';
import { t, tEnum } from '@/i18n';

/** Published by `scripts/sync-bpmn.mjs` from docs/architecture/diagrams/emergency-care.bpmn when the model exists. */
const MODEL_URL = '/emergency-care.bpmn';

interface Diagram {
  canvas: MarkerCanvas & { zoom: (mode: 'fit-viewport', center?: 'auto') => void };
  registry: ElementLookup;
}

/**
 * Loads the real BPMN model; falls back to the placeholder built from the canonical step ids when it is not
 * published yet (the SPA history fallback answers 200 with HTML, hence the content check).
 */
async function loadModel(signal: AbortSignal): Promise<string> {
  try {
    const response = await fetch(new URL(MODEL_URL, window.location.origin), { signal });
    if (response.ok) {
      const xml = await response.text();
      if (xml.includes('definitions') && xml.includes('BPMNDiagram')) return xml;
    }
  } catch {
    // Network failure or abort: the placeholder below keeps the screen useful.
  }
  return placeholderBpmnXml((step) => tEnum('enums.step', step));
}

interface BpmnProcessProps {
  steps: readonly StepState[];
  currentStep: InterventionStep;
}

/**
 * Live view of the emergency process: the BPMN 2.0 diagram of the Temporal workflow, with completed steps
 * tinted and the active step pulsing. It re-highlights on every `interventionUpdated` event.
 */
export function BpmnProcess({ steps, currentStep }: BpmnProcessProps) {
  const host = useRef<HTMLDivElement>(null);
  const applied = useRef<ReadonlyMap<InterventionStep, StepMarker>>(new Map());
  const [diagram, setDiagram] = useState<Diagram | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const abort = new AbortController();
    let viewer: { destroy: () => void } | undefined;
    const cancelled = (): boolean => abort.signal.aborted;

    const start = async (): Promise<void> => {
      const [{ default: NavigatedViewer }, xml] = await Promise.all([import('bpmn-js/lib/NavigatedViewer'), loadModel(abort.signal)]);
      if (cancelled()) return;
      const instance = new NavigatedViewer({ container: element });
      viewer = instance;
      await instance.importXML(xml);
      if (cancelled()) return;
      const canvas = instance.get<Diagram['canvas']>('canvas');
      canvas.zoom('fit-viewport', 'auto');
      applied.current = new Map();
      setDiagram({ canvas, registry: instance.get<ElementLookup>('elementRegistry') });
    };

    start().catch(() => {
      if (!abort.signal.aborted) setFailed(true);
    });

    return () => {
      abort.abort();
      viewer?.destroy();
      setDiagram(null);
    };
  }, []);

  useEffect(() => {
    if (!diagram) return;
    const next = stepMarkers(steps, currentStep);
    syncMarkers(diagram.canvas, diagram.registry, next, applied.current);
    applied.current = next;
  }, [diagram, steps, currentStep]);

  return (
    <div>
      {/* The label lives on a wrapper: bpmn-js fills the canvas with unlabelled SVG that assistive technologies skip. */}
      <div role="img" aria-label={t('clinician.intervention.diagramLabel', { step: tEnum('enums.step', currentStep) })}>
        <div ref={host} aria-hidden className="bpmn-host h-[22rem] w-full bg-surface" />
      </div>
      {!diagram && !failed ? <Spinner className="px-5 py-3" label={t('clinician.intervention.diagramLoading')} /> : null}
      {failed ? <p className="px-5 py-3 text-sm text-ink-soft">{t('clinician.intervention.diagramFailed')}</p> : null}
      <ul className="flex flex-wrap gap-x-5 gap-y-1 border-t border-line px-5 py-2.5 text-xs text-ink-soft" aria-hidden>
        <li className="flex items-center gap-1.5">
          <span className="size-3 border border-ink bg-news-1" /> {t('clinician.intervention.legendActive')}
        </li>
        <li className="flex items-center gap-1.5">
          <span className="size-3 border border-blouse bg-blouse-wash" /> {t('clinician.intervention.legendDone')}
        </li>
        <li className="flex items-center gap-1.5">
          <span className="size-3 border border-dashed border-news-2 bg-surface" /> {t('clinician.intervention.legendCompensated')}
        </li>
        <li className="flex items-center gap-1.5">
          <span className="size-3 border border-news-3 bg-news-3-wash" /> {t('clinician.intervention.legendFailed')}
        </li>
      </ul>
    </div>
  );
}
