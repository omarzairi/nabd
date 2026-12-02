/**
 * Runtime configuration. `/config.js` (generated from the environment when the container starts) assigns
 * `window.__NABD_CONFIG__` before the bundle runs, so one image serves every environment.
 */
export interface NabdConfig {
  /** Origin of the API gateway — the single entry point of every protocol. */
  gatewayUrl: string;
  oidcAuthority: string;
  oidcClientId: string;
  grafanaUrl: string;
  temporalUiUrl: string;
  kafkaUiUrl: string;
}

declare global {
  interface Window {
    __NABD_CONFIG__?: RawConfig;
  }
}

/** What `/config.js` may contain: everything optional and untrusted until resolved. */
export type RawConfig = Partial<NabdConfig>;

const DEFAULT_GATEWAY = 'http://localhost:8000';

const trimSlash = (url: string): string => url.replace(/\/+$/, '');

export function resolveConfig(raw: RawConfig | undefined): NabdConfig {
  const gatewayUrl = trimSlash(raw?.gatewayUrl?.trim() || DEFAULT_GATEWAY);
  return {
    gatewayUrl,
    oidcAuthority: trimSlash(raw?.oidcAuthority?.trim() || `${gatewayUrl}/auth/realms/nabd`),
    oidcClientId: raw?.oidcClientId?.trim() || 'nabd-web',
    grafanaUrl: trimSlash(raw?.grafanaUrl?.trim() || 'http://localhost:3000'),
    temporalUiUrl: trimSlash(raw?.temporalUiUrl?.trim() || 'http://localhost:8233'),
    kafkaUiUrl: trimSlash(raw?.kafkaUiUrl?.trim() || 'http://localhost:8090'),
  };
}

export const config: NabdConfig = resolveConfig(typeof window === 'undefined' ? undefined : window.__NABD_CONFIG__);

/** Public base URLs behind the gateway (platform/gateway/apisix.yaml). */
export const endpoints = {
  portal: `${config.gatewayUrl}/api/portal/v1`,
  graphql: `${config.gatewayUrl}/api/graphql`,
  telemetry: `${config.gatewayUrl}/api/telemetry`,
  hub: `${config.gatewayUrl}/api/hub`,
  ai: `${config.gatewayUrl}/api/ai`,
  simulator: `${config.gatewayUrl}/api/simulator`,
  cnamJson: `${config.gatewayUrl}/api/cnam-json/droits`,
  soap: `${config.gatewayUrl}/soap/cnam`,
  soap12: `${config.gatewayUrl}/soap/cnam/soap12`,
  wsdl: `${config.gatewayUrl}/soap/cnam.wsdl`,
} as const;
