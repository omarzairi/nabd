/**
 * Live BPMN highlighting. The BPMN model of the emergency process uses the canonical `InterventionStep`
 * values as element ids, so the state of an intervention maps one-to-one onto diagram elements.
 */
export const INTERVENTION_STEPS = [
  'TRIGGERED',
  'PATIENT_CONTEXT',
  'COVERAGE_CHECK',
  'ROUTING_DECISION',
  'AMBULANCE_DISPATCH',
  'EMERGENCY_APPOINTMENT',
  'AI_BRIEFING',
  'SHEET_PUBLISHED',
  'AWAITING_ACK',
  'ESCALATED',
  'CARE_SHEET_ISSUED',
  'COMPENSATING',
  'COMPLETED',
  'FALSE_ALARM',
] as const;

export type InterventionStep = (typeof INTERVENTION_STEPS)[number];
export type StepStatus = 'PENDING' | 'STARTED' | 'COMPLETED' | 'FAILED' | 'SKIPPED' | 'COMPENSATED';
export type StepMarker = 'step-done' | 'step-active' | 'step-failed' | 'step-compensated' | 'step-skipped';

export interface StepState {
  step: InterventionStep;
  status: StepStatus;
}

const END_STEPS: readonly InterventionStep[] = ['COMPLETED', 'FALSE_ALARM'];

const STATUS_MARKER: Record<StepStatus, StepMarker | null> = {
  PENDING: null,
  STARTED: 'step-active',
  COMPLETED: 'step-done',
  FAILED: 'step-failed',
  SKIPPED: 'step-skipped',
  COMPENSATED: 'step-compensated',
};

/**
 * Computes the marker of each step from the step history and the current step.
 * The current step pulses ("active") unless it failed or the process reached an end state.
 */
export function stepMarkers(steps: readonly StepState[], currentStep: InterventionStep): Map<InterventionStep, StepMarker> {
  const markers = new Map<InterventionStep, StepMarker>();
  for (const { step, status } of steps) {
    const marker = STATUS_MARKER[status];
    if (marker) markers.set(step, marker);
    else markers.delete(step);
  }
  if (END_STEPS.includes(currentStep)) {
    markers.set(currentStep, 'step-done');
  } else if (markers.get(currentStep) !== 'step-failed') {
    markers.set(currentStep, 'step-active');
  }
  return markers;
}

/** The two bpmn-js services the highlighter needs (kept minimal so tests can fake them). */
export interface MarkerCanvas {
  addMarker(elementId: string, marker: string): void;
  removeMarker(elementId: string, marker: string): void;
}

export interface ElementLookup {
  get(elementId: string): unknown;
}

/** Applies the difference between two marker states to the diagram; unknown element ids are ignored. */
export function syncMarkers(
  canvas: MarkerCanvas,
  registry: ElementLookup,
  next: ReadonlyMap<InterventionStep, StepMarker>,
  previous: ReadonlyMap<InterventionStep, StepMarker>,
): void {
  for (const [step, marker] of previous) {
    if (next.get(step) !== marker && registry.get(step)) canvas.removeMarker(step, marker);
  }
  for (const [step, marker] of next) {
    if (previous.get(step) !== marker && registry.get(step)) canvas.addMarker(step, marker);
  }
}

// --- Placeholder model ----------------------------------------------------------------------------------------------
// Rendered until docs/architecture/diagrams/emergency-care.bpmn is available: same element ids, simplified flow.

type Kind = 'startEvent' | 'endEvent' | 'serviceTask' | 'userTask' | 'exclusiveGateway';

interface Node {
  id: InterventionStep;
  kind: Kind;
  x: number;
  y: number;
}

const NODES: readonly Node[] = [
  { id: 'TRIGGERED', kind: 'startEvent', x: 60, y: 160 },
  { id: 'PATIENT_CONTEXT', kind: 'serviceTask', x: 130, y: 138 },
  { id: 'COVERAGE_CHECK', kind: 'serviceTask', x: 270, y: 138 },
  { id: 'ROUTING_DECISION', kind: 'exclusiveGateway', x: 410, y: 153 },
  { id: 'AMBULANCE_DISPATCH', kind: 'serviceTask', x: 500, y: 60 },
  { id: 'EMERGENCY_APPOINTMENT', kind: 'serviceTask', x: 500, y: 216 },
  { id: 'AI_BRIEFING', kind: 'serviceTask', x: 650, y: 138 },
  { id: 'SHEET_PUBLISHED', kind: 'serviceTask', x: 790, y: 138 },
  { id: 'AWAITING_ACK', kind: 'userTask', x: 930, y: 138 },
  { id: 'ESCALATED', kind: 'serviceTask', x: 930, y: 20 },
  { id: 'CARE_SHEET_ISSUED', kind: 'serviceTask', x: 1070, y: 138 },
  { id: 'COMPLETED', kind: 'endEvent', x: 1220, y: 160 },
  { id: 'COMPENSATING', kind: 'serviceTask', x: 1070, y: 276 },
  { id: 'FALSE_ALARM', kind: 'endEvent', x: 1220, y: 298 },
];

const FLOWS: readonly (readonly [InterventionStep, InterventionStep])[] = [
  ['TRIGGERED', 'PATIENT_CONTEXT'],
  ['PATIENT_CONTEXT', 'COVERAGE_CHECK'],
  ['COVERAGE_CHECK', 'ROUTING_DECISION'],
  ['ROUTING_DECISION', 'AMBULANCE_DISPATCH'],
  ['ROUTING_DECISION', 'EMERGENCY_APPOINTMENT'],
  ['AMBULANCE_DISPATCH', 'AI_BRIEFING'],
  ['EMERGENCY_APPOINTMENT', 'AI_BRIEFING'],
  ['AI_BRIEFING', 'SHEET_PUBLISHED'],
  ['SHEET_PUBLISHED', 'AWAITING_ACK'],
  ['AWAITING_ACK', 'ESCALATED'],
  ['ESCALATED', 'AWAITING_ACK'],
  ['AWAITING_ACK', 'CARE_SHEET_ISSUED'],
  ['CARE_SHEET_ISSUED', 'COMPLETED'],
  ['AWAITING_ACK', 'COMPENSATING'],
  ['COMPENSATING', 'FALSE_ALARM'],
];

const size = (kind: Kind): { w: number; h: number } =>
  kind === 'startEvent' || kind === 'endEvent' ? { w: 36, h: 36 } : kind === 'exclusiveGateway' ? { w: 50, h: 50 } : { w: 110, h: 80 };

const escapeXml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Builds a valid BPMN 2.0 document (process + diagram interchange) from the canonical step ids. */
export function placeholderBpmnXml(label: (step: InterventionStep) => string): string {
  const byId = new Map(NODES.map((node) => [node.id, node]));
  const elements = NODES.map((node) => `    <bpmn:${node.kind} id="${node.id}" name="${escapeXml(label(node.id))}" />`).join('\n');
  const flows = FLOWS.map(([from, to]) => `    <bpmn:sequenceFlow id="Flow_${from}_${to}" sourceRef="${from}" targetRef="${to}" />`).join('\n');

  const shapes = NODES.map((node) => {
    const { w, h } = size(node.kind);
    return `      <bpmndi:BPMNShape id="${node.id}_di" bpmnElement="${node.id}"><dc:Bounds x="${node.x}" y="${node.y}" width="${w}" height="${h}" /></bpmndi:BPMNShape>`;
  }).join('\n');

  const edges = FLOWS.map(([from, to]) => {
    const a = byId.get(from);
    const b = byId.get(to);
    if (!a || !b) return '';
    const sa = size(a.kind);
    const sb = size(b.kind);
    const ay = a.y + sa.h / 2;
    const by = b.y + sb.h / 2;
    // Same row: straight line; otherwise leave/enter through the top or bottom edge with one bend.
    const points =
      Math.abs(ay - by) < 1
        ? [
            [a.x + sa.w, ay],
            [b.x, by],
          ]
        : b.x > a.x
          ? [
              [a.x + sa.w / 2, by < ay ? a.y : a.y + sa.h],
              [a.x + sa.w / 2, by],
              [b.x, by],
            ]
          : [
              [a.x + sa.w / 2 + (by > ay ? -25 : 25), by > ay ? a.y + sa.h : a.y],
              [b.x + sb.w / 2 + (by > ay ? -25 : 25), by > ay ? b.y : b.y + sb.h],
            ];
    const waypoints = points.map(([x, y]) => `<di:waypoint x="${x}" y="${y}" />`).join('');
    return `      <bpmndi:BPMNEdge id="Flow_${from}_${to}_di" bpmnElement="Flow_${from}_${to}">${waypoints}</bpmndi:BPMNEdge>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Definitions_placeholder" targetNamespace="https://nabd.tn/bpmn">
  <bpmn:process id="EmergencyCareWorkflow" isExecutable="false">
${elements}
${flows}
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram_placeholder">
    <bpmndi:BPMNPlane id="Plane_placeholder" bpmnElement="EmergencyCareWorkflow">
${shapes}
${edges}
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
`;
}
