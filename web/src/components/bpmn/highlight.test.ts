import { describe, expect, it, vi } from 'vitest';

import { INTERVENTION_STEPS, placeholderBpmnXml, stepMarkers, syncMarkers } from './highlight';

describe('stepMarkers', () => {
  it('marks completed steps as done and the current step as active', () => {
    const markers = stepMarkers(
      [
        { step: 'TRIGGERED', status: 'COMPLETED' },
        { step: 'PATIENT_CONTEXT', status: 'COMPLETED' },
        { step: 'COVERAGE_CHECK', status: 'STARTED' },
      ],
      'COVERAGE_CHECK',
    );
    expect(markers.get('TRIGGERED')).toBe('step-done');
    expect(markers.get('PATIENT_CONTEXT')).toBe('step-done');
    expect(markers.get('COVERAGE_CHECK')).toBe('step-active');
    expect(markers.has('AI_BRIEFING')).toBe(false);
  });

  it('highlights the current step even when the history has not caught up yet', () => {
    const markers = stepMarkers([{ step: 'TRIGGERED', status: 'COMPLETED' }], 'AWAITING_ACK');
    expect(markers.get('AWAITING_ACK')).toBe('step-active');
  });

  it('shows failed, skipped and compensated steps with their own marker', () => {
    const markers = stepMarkers(
      [
        { step: 'AMBULANCE_DISPATCH', status: 'COMPENSATED' },
        { step: 'EMERGENCY_APPOINTMENT', status: 'SKIPPED' },
        { step: 'AI_BRIEFING', status: 'FAILED' },
        { step: 'COMPENSATING', status: 'STARTED' },
      ],
      'COMPENSATING',
    );
    expect(markers.get('AMBULANCE_DISPATCH')).toBe('step-compensated');
    expect(markers.get('EMERGENCY_APPOINTMENT')).toBe('step-skipped');
    expect(markers.get('AI_BRIEFING')).toBe('step-failed');
    expect(markers.get('COMPENSATING')).toBe('step-active');
  });

  it('stops pulsing once the process reaches an end state', () => {
    expect(stepMarkers([{ step: 'COMPLETED', status: 'COMPLETED' }], 'COMPLETED').get('COMPLETED')).toBe('step-done');
    expect(stepMarkers([], 'FALSE_ALARM').get('FALSE_ALARM')).toBe('step-done');
  });

  it('keeps a failed current step red rather than active', () => {
    const markers = stepMarkers([{ step: 'CARE_SHEET_ISSUED', status: 'FAILED' }], 'CARE_SHEET_ISSUED');
    expect(markers.get('CARE_SHEET_ISSUED')).toBe('step-failed');
  });
});

describe('syncMarkers', () => {
  const fakeDiagram = (ids: string[]) => {
    const canvas = { addMarker: vi.fn(), removeMarker: vi.fn() };
    const registry = { get: (id: string) => (ids.includes(id) ? { id } : undefined) };
    return { canvas, registry };
  };

  it('adds the markers of the new state and removes the ones that no longer apply', () => {
    const { canvas, registry } = fakeDiagram([...INTERVENTION_STEPS]);
    const first = stepMarkers([{ step: 'TRIGGERED', status: 'STARTED' }], 'TRIGGERED');
    syncMarkers(canvas, registry, first, new Map());
    expect(canvas.addMarker).toHaveBeenCalledWith('TRIGGERED', 'step-active');

    const second = stepMarkers(
      [
        { step: 'TRIGGERED', status: 'COMPLETED' },
        { step: 'PATIENT_CONTEXT', status: 'STARTED' },
      ],
      'PATIENT_CONTEXT',
    );
    syncMarkers(canvas, registry, second, first);
    expect(canvas.removeMarker).toHaveBeenCalledWith('TRIGGERED', 'step-active');
    expect(canvas.addMarker).toHaveBeenCalledWith('TRIGGERED', 'step-done');
    expect(canvas.addMarker).toHaveBeenCalledWith('PATIENT_CONTEXT', 'step-active');
  });

  it('skips steps the loaded model does not contain', () => {
    const { canvas, registry } = fakeDiagram(['TRIGGERED']);
    syncMarkers(canvas, registry, stepMarkers([], 'ESCALATED'), new Map());
    expect(canvas.addMarker).not.toHaveBeenCalled();
  });

  it('does not touch markers that did not change', () => {
    const { canvas, registry } = fakeDiagram([...INTERVENTION_STEPS]);
    const state = stepMarkers([{ step: 'TRIGGERED', status: 'COMPLETED' }], 'PATIENT_CONTEXT');
    syncMarkers(canvas, registry, state, state);
    expect(canvas.addMarker).not.toHaveBeenCalled();
    expect(canvas.removeMarker).not.toHaveBeenCalled();
  });
});

describe('placeholderBpmnXml', () => {
  it('declares one element per canonical intervention step, with diagram coordinates', () => {
    const xml = placeholderBpmnXml((step) => `Libellé ${step}`);
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    for (const step of INTERVENTION_STEPS) {
      expect(xml).toContain(`id="${step}"`);
      expect(xml).toContain(`bpmnElement="${step}"`);
    }
    expect(xml).toContain('Libellé AWAITING_ACK');
  });
});
