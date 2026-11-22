#!/bin/sh
# Generates /config.js from the environment when the container starts, so one image serves every
# environment (twelve-factor config). Runs as the unprivileged nginx user: the file goes to /tmp, which
# nginx serves through an alias (see default.conf.template). NABD_CONFIG_DIR overrides the directory (tests).
set -eu

out_dir="${NABD_CONFIG_DIR:-/tmp/nabd}"
gateway="${NABD_GATEWAY_URL:-http://localhost:8000}"
gateway="${gateway%/}"
authority="${NABD_OIDC_AUTHORITY:-}"
[ -n "$authority" ] || authority="$gateway/auth/realms/nabd"

# Escapes a value for a double-quoted JavaScript string literal: backslash, quote, `<` (no `</script>`),
# CR / LF, and the Unicode line separators U+2028 / U+2029 (line terminators in older JavaScript engines).
# Newlines are turned into a placeholder byte first so that sed sees one line.
nl_mark=$(printf '\001')
cr=$(printf '\r')
ls=$(printf '\342\200\250')
ps=$(printf '\342\200\251')
js() {
  printf '%s' "$1" | tr '\n' '\001' | LC_ALL=C sed \
    -e 's/\\/\\\\/g' \
    -e 's/"/\\"/g' \
    -e 's/</\\u003c/g' \
    -e "s/${nl_mark}/\\\\n/g" \
    -e "s/${cr}/\\\\r/g" \
    -e "s/${ls}/\\\\u2028/g" \
    -e "s/${ps}/\\\\u2029/g"
}

# Demonstration accounts (fictitious users of the dev realm, platform/keycloak/nabd-realm.json). They are
# published only when the deployment opts in with NABD_DEMO_MODE=true — never by default.
demo_accounts='[]'
if [ "${NABD_DEMO_MODE:-false}" = "true" ]; then
  demo_accounts='[
    { role: "patient", username: "ahmed.bensalah", password: "nabd-patient-2026" },
    { role: "medecin", username: "dr.belhadj", password: "nabd-demo-2026" },
    { role: "infirmier", username: "inf.ayari", password: "nabd-demo-2026" },
    { role: "admin", username: "admin.nabd", password: "nabd-admin-2026" }
  ]'
fi

mkdir -p "$out_dir"
cat > "$out_dir/config.js" <<EOF
window.__NABD_CONFIG__ = {
  gatewayUrl: "$(js "$gateway")",
  oidcAuthority: "$(js "${authority%/}")",
  oidcClientId: "$(js "${NABD_OIDC_CLIENT_ID:-nabd-web}")",
  grafanaUrl: "$(js "${NABD_GRAFANA_URL:-http://localhost:3000}")",
  temporalUiUrl: "$(js "${NABD_TEMPORAL_UI_URL:-http://localhost:8233}")",
  kafkaUiUrl: "$(js "${NABD_KAFKA_UI_URL:-http://localhost:8090}")",
  demoAccounts: $demo_accounts
};
EOF

echo "40-nabd-config.sh: wrote $out_dir/config.js (gateway: $gateway, demo mode: ${NABD_DEMO_MODE:-false})"
