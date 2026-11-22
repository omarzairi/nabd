import type { components, paths } from './generated/simulator';
import { createRestClient, expectData } from './http';
import { endpoints } from '@/config';

/** Typed client of the device simulator control API (admin only) — `/api/simulator` behind the gateway. */
export type Scenario = components['schemas']['Scenario'];
export type ScenarioState = components['schemas']['ScenarioState'];
export type Device = components['schemas']['Device'];
export type HealthStatus = components['schemas']['HealthStatus'];

export const SCENARIOS: readonly Scenario[] = ['CARDIAC_EVENT', 'RESPIRATORY_DISTRESS', 'TACHYCARDIA', 'FALL', 'NORMAL'];

const client = createRestClient<paths>(endpoints.simulator);

export const simulator = {
  async listDevices(): Promise<Device[]> {
    return expectData(await client.GET('/devices')).items;
  },

  async startScenario(patientId: string, scenario: Scenario): Promise<ScenarioState> {
    return expectData(await client.POST('/scenarios/{patientId}', { params: { path: { patientId } }, body: { scenario } }));
  },

  async readiness(): Promise<HealthStatus> {
    return expectData(await client.GET('/health/ready'));
  },
};
