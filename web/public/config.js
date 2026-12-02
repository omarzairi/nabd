// Development defaults. In the container this file is regenerated from the environment at start
// (see nginx/40-nabd-config.sh) — the same image runs in every environment.
window.__NABD_CONFIG__ = {
  gatewayUrl: 'http://localhost:8000',
  oidcAuthority: 'http://localhost:8000/auth/realms/nabd',
  oidcClientId: 'nabd-web',
  grafanaUrl: 'http://localhost:3000',
  temporalUiUrl: 'http://localhost:8233',
  kafkaUiUrl: 'http://localhost:8090',
};
