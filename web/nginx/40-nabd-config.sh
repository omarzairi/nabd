#!/bin/sh
# Generates /config.js from the environment when the container starts, so one image serves every
# environment (twelve-factor config). Runs as the unprivileged nginx user: the file goes to /tmp, which
# nginx serves through an alias (see default.conf.template).
set -eu

gateway="${NABD_GATEWAY_URL:-http://localhost:8000}"
gateway="${gateway%/}"
authority="${NABD_OIDC_AUTHORITY:-}"
[ -n "$authority" ] || authority="$gateway/auth/realms/nabd"

# Escapes a value for a double-quoted JavaScript string literal.
js() {
  printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/</\\u003c/g'
}

mkdir -p /tmp/nabd
cat > /tmp/nabd/config.js <<EOF
window.__NABD_CONFIG__ = {
  gatewayUrl: "$(js "$gateway")",
  oidcAuthority: "$(js "${authority%/}")",
  oidcClientId: "$(js "${NABD_OIDC_CLIENT_ID:-nabd-web}")",
  grafanaUrl: "$(js "${NABD_GRAFANA_URL:-http://localhost:3000}")",
  temporalUiUrl: "$(js "${NABD_TEMPORAL_UI_URL:-http://localhost:8233}")",
  kafkaUiUrl: "$(js "${NABD_KAFKA_UI_URL:-http://localhost:8090}")"
};
EOF

echo "40-nabd-config.sh: wrote /tmp/nabd/config.js (gateway: $gateway)"
