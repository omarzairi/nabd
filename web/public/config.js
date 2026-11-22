// Development defaults. In the container this file is regenerated from the environment at start
// (see nginx/40-nabd-config.sh) — the same image runs in every environment.
window.__NABD_CONFIG__ = {
  gatewayUrl: 'http://localhost:8000',
  oidcAuthority: 'http://localhost:8000/auth/realms/nabd',
  oidcClientId: 'nabd-web',
  grafanaUrl: 'http://localhost:3000',
  temporalUiUrl: 'http://localhost:8233',
  kafkaUiUrl: 'http://localhost:8090',
  // Demo mode (development only): fictitious accounts of the realm file, shown on the sign-in screen.
  demoAccounts: [
    { role: 'patient', username: 'ahmed.bensalah', password: 'nabd-patient-2026' },
    { role: 'medecin', username: 'dr.belhadj', password: 'nabd-demo-2026' },
    { role: 'infirmier', username: 'inf.ayari', password: 'nabd-demo-2026' },
    { role: 'admin', username: 'admin.nabd', password: 'nabd-admin-2026' },
  ],
};
