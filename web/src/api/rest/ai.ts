import type { components, paths } from './generated/ai';
import { createRestClient, expectData } from './http';
import { endpoints } from '@/config';

/** Typed client of the AI copilot (REST) — `/api/ai` behind the gateway. */
export type AssistantMessageResponse = components['schemas']['AssistantMessageResponse'];
export type AssistantToolCall = AssistantMessageResponse['toolCalls'][number];
export type HealthStatus = components['schemas']['HealthStatus'];

const client = createRestClient<paths>(endpoints.ai);

export const ai = {
  /** Sends one turn to the patient assistant; the copilot calls MCP tools with the patient's exchanged token. */
  async sendAssistantMessage(message: string, conversationId?: string): Promise<AssistantMessageResponse> {
    return expectData(await client.POST('/v1/assistant/messages', { body: { message, conversationId } }));
  },

  async readiness(): Promise<HealthStatus> {
    return expectData(await client.GET('/health/ready'));
  },
};
