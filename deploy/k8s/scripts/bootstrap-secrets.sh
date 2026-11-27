#!/usr/bin/env bash
# =====================================================================================================================
# Nabd — create the platform's Secrets in the current namespace (idempotent)
# =====================================================================================================================
#   nabd-secrets   random passwords, client secrets and salts (the Kubernetes counterpart of deploy/compose/.env)
#   cnam-signing   demo CNAM XML-DSig key pair: PKCS#12 keystore (cnam-soap) + PEM certificate (integration-hub)
#   nabd-llm       ANTHROPIC_API_KEY, only when the variable is set (refreshed on every run)
#
# Existing nabd-secrets / cnam-signing are kept as they are: the database volumes were initialised with those
# passwords, regenerating them would lock the services out. Delete the Secret AND the PVCs to start over.
# Values are generated with openssl and passed through a 0600 temp file, never on a command line.
# =====================================================================================================================
set -euo pipefail
export MSYS_NO_PATHCONV=1                           # Git Bash on Windows: keep "/C=TN/..." as is for openssl

KUBECTL=${KUBECTL:-kubectl}
LABEL=app.kubernetes.io/part-of=nabd

# Keys of nabd-secrets: same names as deploy/compose/.env, read by the manifests in deploy/k8s/base.
SECRET_KEYS=(
  POSTGRES_PASSWORD
  KEYCLOAK_DB_PASSWORD
  CNAM_DB_PASSWORD
  PORTAL_DB_PASSWORD
  TELEMETRY_DB_PASSWORD
  DASHBOARD_DB_PASSWORD
  KEYCLOAK_ADMIN_PASSWORD
  SVC_ORCHESTRATOR_CLIENT_SECRET
  SVC_HUB_CLIENT_SECRET
  SVC_DASHBOARD_CLIENT_SECRET
  SVC_AI_CLIENT_SECRET
  SVC_MCP_CLIENT_SECRET
  SVC_SIMULATOR_CLIENT_SECRET
  CNAM_WS_PASSWORD_HUB
  CNAM_WS_PASSWORD_GATEWAY
  GRAFANA_ADMIN_PASSWORD
  PSEUDONYM_SALT
  CNAM_SIGNING_KEYSTORE_PASSWORD
)

tmp=$(mktemp -d)
# Git Bash on Windows: oc.exe / kubectl.exe are native programs and cannot open "/tmp/…" (path conversion is off
# above), so hand them a C:/… path, which bash and openssl read too.
if command -v cygpath >/dev/null; then tmp=$(cygpath -m "$tmp"); fi
trap 'rm -rf "$tmp"' EXIT
umask 077

exists() { "$KUBECTL" get secret "$1" >/dev/null 2>&1; }

if exists nabd-secrets; then
  echo "secret/nabd-secrets kept (already present)"
else
  for key in "${SECRET_KEYS[@]}"; do
    # 48 hex characters: safe inside URLs and connection strings (postgres://user:password@host).
    printf '%s=%s\n' "$key" "$(openssl rand -hex 24)"
  done >"$tmp/nabd-secrets.env"
  "$KUBECTL" create secret generic nabd-secrets --from-env-file="$tmp/nabd-secrets.env"
  "$KUBECTL" label secret nabd-secrets "$LABEL" --overwrite >/dev/null
fi

if exists cnam-signing; then
  echo "secret/cnam-signing kept (already present)"
else
  KEYSTORE_PASSWORD=$("$KUBECTL" get secret nabd-secrets -o jsonpath='{.data.CNAM_SIGNING_KEYSTORE_PASSWORD}' | base64 -d)
  export KEYSTORE_PASSWORD
  # Same identity, key size and validity as the Compose one-shot (keytool -genkeypair, alias cnam-nabd-demo).
  openssl req -x509 -newkey rsa:3072 -sha256 -days 825 -nodes \
    -subj "/C=TN/O=Nabd (simulation)/OU=cnam-soap/CN=CNAM Nabd demo signing" \
    -keyout "$tmp/cnam-signing.key" -out "$tmp/cnam-signing.crt" 2>/dev/null
  openssl pkcs12 -export -name cnam-nabd-demo \
    -inkey "$tmp/cnam-signing.key" -in "$tmp/cnam-signing.crt" \
    -out "$tmp/cnam-signing.p12" -passout env:KEYSTORE_PASSWORD
  "$KUBECTL" create secret generic cnam-signing \
    --from-file=cnam-signing.p12="$tmp/cnam-signing.p12" \
    --from-file=cnam-signing.crt="$tmp/cnam-signing.crt"
  "$KUBECTL" label secret cnam-signing "$LABEL" --overwrite >/dev/null
fi

if [ -n "${ANTHROPIC_API_KEY:-}" ]; then
  printf 'ANTHROPIC_API_KEY=%s\n' "$ANTHROPIC_API_KEY" >"$tmp/nabd-llm.env"
  "$KUBECTL" create secret generic nabd-llm --from-env-file="$tmp/nabd-llm.env" \
    --dry-run=client -o yaml | "$KUBECTL" apply -f -
  "$KUBECTL" label secret nabd-llm "$LABEL" --overwrite >/dev/null
else
  echo "ANTHROPIC_API_KEY not set: the AI copilot uses its rules engine (secret/nabd-llm left untouched)"
fi
