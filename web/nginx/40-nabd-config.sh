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

# No credential is ever published here: the demonstration accounts are handed out with the demo material.
mkdir -p "$out_dir"
cat > "$out_dir/config.js" <<EOF
window.__NABD_CONFIG__ = {
  gatewayUrl: "$(js "$gateway")",
  oidcAuthority: "$(js "${authority%/}")",
  oidcClientId: "$(js "${NABD_OIDC_CLIENT_ID:-nabd-web}")",
  grafanaUrl: "$(js "${NABD_GRAFANA_URL:-http://localhost:3000}")",
  temporalUiUrl: "$(js "${NABD_TEMPORAL_UI_URL:-http://localhost:8233}")",
  kafkaUiUrl: "$(js "${NABD_KAFKA_UI_URL:-http://localhost:8090}")"
};
EOF

echo "40-nabd-config.sh: wrote $out_dir/config.js (gateway: $gateway)"
