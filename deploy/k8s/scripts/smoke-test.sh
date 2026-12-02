#!/usr/bin/env bash
# =====================================================================================================================
# Nabd — smoke test through the public entry point (what a browser or an API client meets first)
# =====================================================================================================================
#   deploy/k8s/scripts/smoke-test.sh https://nabd-<namespace>.apps.<cluster>     # OpenShift Route
#   deploy/k8s/scripts/smoke-test.sh http://localhost:8000                       # kind / Compose
# Exit code 1 if any check fails. The first check waits up to WAIT_SECONDS (default 300) for the Route/gateway.
# =====================================================================================================================
set -uo pipefail

BASE=${1:?usage: smoke-test.sh <public-url>}
BASE=${BASE%/}
WAIT_SECONDS=${WAIT_SECONDS:-300}
failures=0

status() { curl -ks -o /dev/null -w '%{http_code}' --max-time 20 "$@" || echo 000; }

check() { # check <description> <expected status> <url> [curl options...]
  local description=$1 expected=$2 url=$3
  shift 3
  local got
  got=$(status "$@" "$url")
  if [ "$got" = "$expected" ]; then
    printf 'ok    %-55s %s\n' "$description" "$got"
  else
    printf 'FAIL  %-55s expected %s, got %s (%s)\n' "$description" "$expected" "$got" "$url"
    failures=$((failures + 1))
  fi
}

printf 'Waiting for %s ' "$BASE"
deadline=$((SECONDS + WAIT_SECONDS))
until [ "$(status "$BASE/")" = "200" ] || [ "$SECONDS" -ge "$deadline" ]; do printf '.'; sleep 5; done
echo

check "web client (SPA)" 200 "$BASE/"
check "runtime configuration /config.js" 200 "$BASE/config.js"
check "OIDC discovery of the nabd realm" 200 "$BASE/auth/realms/nabd/.well-known/openid-configuration"
check "REST API without a token is refused (edge JWT)" 401 "$BASE/api/portal/v1/practitioners"
check "GraphQL without a token is refused" 401 "$BASE/api/graphql" -X POST -H 'Content-Type: application/json' \
  --data '{"query":"{ __typename }"}'
check "raw SOAP explorer requires an admin token" 401 "$BASE/soap/cnam.wsdl"
check "MCP server answers 401 + WWW-Authenticate" 401 "$BASE/mcp" -X POST -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"ping"}'
check "unknown API path → JSON 404" 404 "$BASE/api/does-not-exist"
check "Kafka UI requires the ops password (basic auth)" 401 "$BASE/ops/kafka/"
check "Temporal UI requires the ops password (basic auth)" 401 "$BASE/ops/temporal/"

# Tokens must carry the public URL as issuer, otherwise every service rejects them.
issuer=$(curl -ks --max-time 20 "$BASE/auth/realms/nabd/.well-known/openid-configuration" |
  sed -n 's/.*"issuer":"\([^"]*\)".*/\1/p')
if [ "$issuer" = "$BASE/auth/realms/nabd" ]; then
  printf 'ok    %-55s %s\n' "token issuer is the public URL" "$issuer"
else
  printf 'FAIL  %-55s expected %s, got %s\n' "token issuer is the public URL" "$BASE/auth/realms/nabd" "${issuer:-<none>}"
  failures=$((failures + 1))
fi

if [ "$failures" -gt 0 ]; then
  echo "$failures check(s) failed"
  exit 1
fi
echo "all checks passed"
