import { render, screen, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BpmnProcess } from './BpmnProcess';
import type { StepState } from './highlight';
import { server } from '@/test/server';

// bpmn-js needs a real SVG engine; the viewer is replaced by a recorder exposing the two services we use.
const viewer = vi.hoisted(() => ({
  importXML: vi.fn<(xml: string) => Promise<void>>(),
  addMarker: vi.fn<(id: string, marker: string) => void>(),
  removeMarker: vi.fn<(id: string, marker: string) => void>(),
  zoom: vi.fn(),
  destroy: vi.fn(),
}));

vi.mock('bpmn-js/lib/NavigatedViewer', () => ({
  default: class FakeViewer {
    importXML = viewer.importXML;
    destroy = viewer.destroy;
    get(service: string): unknown {
      return service === 'canvas'
        ? { addMarker: viewer.addMarker, removeMarker: viewer.removeMarker, zoom: viewer.zoom }
        : { get: (id: string) => ({ id }) };
    }
  },
}));

const REAL_MODEL = `<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"><bpmn:process id="P"><bpmn:task id="TRIGGERED"/></bpmn:process><bpmndi:BPMNDiagram id="D"/></bpmn:definitions>`;

const started: StepState[] = [
  { step: 'TRIGGERED', status: 'COMPLETED' },
  { step: 'PATIENT_CONTEXT', status: 'STARTED' },
];

describe('BpmnProcess', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    viewer.importXML.mockResolvedValue();
    // What nginx answers while the model is not published: the SPA shell, with a 200.
    server.use(http.get('*/emergency-care.bpmn', () => HttpResponse.html('<!doctype html><div id="root"></div>')));
  });

  it('renders the placeholder model built from the canonical step ids when the real one is not published', async () => {
    render(<BpmnProcess steps={started} currentStep="PATIENT_CONTEXT" />);
    await waitFor(() => expect(viewer.importXML).toHaveBeenCalledOnce());
    const xml = viewer.importXML.mock.calls[0]?.[0] ?? '';
    expect(xml).toContain('id="AWAITING_ACK"');
    expect(xml).toContain('name="Attente d’acquittement"');
  });

  it('loads the real BPMN model when it is published', async () => {
    server.use(http.get('*/emergency-care.bpmn', () => HttpResponse.xml(REAL_MODEL)));
    render(<BpmnProcess steps={started} currentStep="PATIENT_CONTEXT" />);
    await waitFor(() => expect(viewer.importXML).toHaveBeenCalledWith(REAL_MODEL));
  });

  it('highlights finished steps and the active step once the diagram is ready', async () => {
    render(<BpmnProcess steps={started} currentStep="PATIENT_CONTEXT" />);
    await waitFor(() => expect(viewer.addMarker).toHaveBeenCalledWith('PATIENT_CONTEXT', 'step-active'));
    expect(viewer.addMarker).toHaveBeenCalledWith('TRIGGERED', 'step-done');
    expect(viewer.zoom).toHaveBeenCalledWith('fit-viewport', 'auto');
    expect(screen.getByRole('img')).toHaveAccessibleName('Diagramme BPMN du processus d’urgence. Étape en cours : Dossier patient.');
  });

  it('moves the highlight when an interventionUpdated event changes the current step', async () => {
    const { rerender } = render(<BpmnProcess steps={started} currentStep="PATIENT_CONTEXT" />);
    await waitFor(() => expect(viewer.addMarker).toHaveBeenCalledWith('PATIENT_CONTEXT', 'step-active'));
    viewer.addMarker.mockClear();

    rerender(
      <BpmnProcess
        steps={[
          { step: 'TRIGGERED', status: 'COMPLETED' },
          { step: 'PATIENT_CONTEXT', status: 'COMPLETED' },
          { step: 'COVERAGE_CHECK', status: 'STARTED' },
        ]}
        currentStep="COVERAGE_CHECK"
      />,
    );

    await waitFor(() => expect(viewer.addMarker).toHaveBeenCalledWith('COVERAGE_CHECK', 'step-active'));
    expect(viewer.removeMarker).toHaveBeenCalledWith('PATIENT_CONTEXT', 'step-active');
    expect(viewer.addMarker).toHaveBeenCalledWith('PATIENT_CONTEXT', 'step-done');
    // Unchanged steps are left alone, and the model is not imported again.
    expect(viewer.addMarker).not.toHaveBeenCalledWith('TRIGGERED', 'step-done');
    expect(viewer.importXML).toHaveBeenCalledOnce();
    expect(screen.getByRole('img')).toHaveAccessibleName(/Étape en cours : Droits CNAM\./);
  });

  it('releases the viewer when unmounted', async () => {
    const { unmount } = render(<BpmnProcess steps={started} currentStep="PATIENT_CONTEXT" />);
    await waitFor(() => expect(viewer.addMarker).toHaveBeenCalled());
    unmount();
    expect(viewer.destroy).toHaveBeenCalledOnce();
  });
});
