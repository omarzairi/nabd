#!/usr/bin/env bash
# =====================================================================================================================
# Nabd — developer helper for the local Docker Compose stack (Linux, WSL, Git Bash; macOS needs bash >= 4, e.g.
# Homebrew `bash` — the system bash 3.2 lacks `mapfile`).
# Windows PowerShell twin: scripts/dev.ps1 (same commands).
#
#   scripts/dev.sh init                     create deploy/compose/.env with random secrets (once)
#   scripts/dev.sh up [profile...]          start core infra (+ profiles: observability tools ai-local apps)
#   scripts/dev.sh down                     stop every container, keep volumes
#   scripts/dev.sh reset --yes              stop and DELETE volumes (databases, topics, realm) — fresh start
#   scripts/dev.sh ps | logs [service...]   status / follow logs
#   scripts/dev.sh seed                     re-run the idempotent Kafka topic provisioning
#   scripts/dev.sh config                   validate the compose file (all profiles)
#   scripts/dev.sh verify                   end-to-end platform checks (issuer, tokens, topics, gateway)
# =====================================================================================================================
set -euo pipefail
if ((BASH_VERSINFO[0] < 4)); then
  echo "scripts/dev.sh needs bash >= 4 (found ${BASH_VERSION}); on macOS: brew install bash" >&2
  exit 1
fi
# Git Bash (MSYS) would rewrite container paths such as /opt/kafka/... into Windows paths: disable the conversion
# and give docker.exe native (D:/...) host paths instead (`pwd -W` only exists on MSYS; elsewhere plain `pwd`).
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && { pwd -W 2>/dev/null || pwd; })"
COMPOSE_DIR="${ROOT}/deploy/compose"
COMPOSE_FILE="${COMPOSE_DIR}/compose.yaml"
ENV_FILE="${COMPOSE_DIR}/.env"
ENV_TEMPLATE="${COMPOSE_DIR}/.env.example"
ASYNCAPI="${ROOT}/contracts/asyncapi/nabd-events.v1.yaml"
ALL_PROFILES=(observability tools ai-local apps)

GATEWAY="${NABD_GATEWAY:-http://localhost:8000}"
ISSUER="http://localhost:8000/auth/realms/nabd"
TOKEN_URL="${GATEWAY}/auth/realms/nabd/protocol/openid-connect/token"
# Demo credentials (dev only, documented in deploy/compose/README.md).
STAFF_PASSWORD="${NABD_STAFF_PASSWORD:-nabd-demo-2026}"
ADMIN_PASSWORD="${NABD_ADMIN_PASSWORD:-nabd-admin-2026}"
PATIENT_PASSWORD="${NABD_PATIENT_PASSWORD:-nabd-patient-2026}"

compose() {
  docker compose -f "${COMPOSE_FILE}" "$@"
}

all_profiles_args() {
  local p
  for p in "${ALL_PROFILES[@]}"; do printf -- '--profile\n%s\n' "${p}"; done
}

random_secret() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 24
  else
    od -An -N24 -tx1 /dev/urandom | tr -d ' \n'
  fi
}

cmd_init() {
  if [[ -f "${ENV_FILE}" ]]; then
    echo "deploy/compose/.env already exists — left untouched."
    return 0
  fi
  local line key value
  umask 077
  while IFS= read -r line || [[ -n "${line}" ]]; do
    if [[ "${line}" =~ ^([A-Z0-9_]+)=change-me-.*$ ]]; then
      key="${BASH_REMATCH[1]}"
      value="$(random_secret)"
      printf '%s=%s\n' "${key}" "${value}"
    else
      printf '%s\n' "${line}"
    fi
  done <"${ENV_TEMPLATE}" >"${ENV_FILE}"
  echo "deploy/compose/.env created with random secrets (git-ignored)."
}

cmd_up() {
  [[ -f "${ENV_FILE}" ]] || cmd_init
  local args=() p
  for p in "$@"; do args+=(--profile "${p}"); done
  compose "${args[@]}" up -d
  echo
  compose "${args[@]}" ps --format 'table {{.Service}}\t{{.Status}}'
  echo
  echo "Gateway: http://localhost:8000   Keycloak admin: http://localhost:8000/auth/admin/   Temporal UI: http://localhost:8233/ops/temporal/"
}

cmd_down() {
  mapfile -t profiles < <(all_profiles_args)
  compose "${profiles[@]}" down --remove-orphans
}

cmd_reset() {
  if [[ "${1:-}" != "--yes" ]]; then
    echo "This deletes every Nabd volume (databases, Kafka topics, Keycloak realm, Temporal history)."
    echo "Re-run with: scripts/dev.sh reset --yes"
    return 1
  fi
  mapfile -t profiles < <(all_profiles_args)
  compose "${profiles[@]}" down --remove-orphans --volumes
}

cmd_ps() {
  mapfile -t profiles < <(all_profiles_args)
  compose "${profiles[@]}" ps --all --format 'table {{.Service}}\t{{.Status}}\t{{.Ports}}'
}

cmd_logs() {
  mapfile -t profiles < <(all_profiles_args)
  compose "${profiles[@]}" logs --follow --tail=200 "$@"
}

cmd_seed() {
  compose run --rm kafka-init
  echo "Keycloak realm 'nabd' is imported on the first start of an empty database (scripts/dev.sh reset --yes to re-import)."
  echo "Application data is seeded by each service from contracts/seed/seed-data.yaml (its own migrations)."
}

cmd_config() {
  [[ -f "${ENV_FILE}" ]] || cmd_init
  mapfile -t profiles < <(all_profiles_args)
  compose "${profiles[@]}" config --quiet
  echo "compose.yaml is valid (all profiles)."
}

# --- verify -----------------------------------------------------------------------------------------------------------
FAILURES=0
pass() { printf '  PASS  %s\n' "$*"; }
fail() { printf '  FAIL  %s\n' "$*"; FAILURES=$((FAILURES + 1)); }
check() { # check <description> <command...>
  local description="$1"
  shift
  if "$@"; then pass "${description}"; else fail "${description}"; fi
}

# Decodes the payload (claims) of a JWT.
jwt_claims() {
  local payload="${1#*.}"
  payload="${payload%%.*}"
  payload="$(printf '%s' "${payload}" | tr '_-' '/+')"
  case $((${#payload} % 4)) in
    2) payload="${payload}==" ;;
    3) payload="${payload}=" ;;
  esac
  printf '%s' "${payload}" | base64 -d 2>/dev/null || true
}

access_token() { # access_token <curl args...>
  { curl -s "$@" "${TOKEN_URL}" || true; } | sed -nE 's/.*"access_token":"([^"]+)".*/\1/p'
}

password_token() { # password_token <username> <password> [scope]
  access_token -d grant_type=password -d client_id=nabd-e2e -d "username=$1" -d "password=$2" \
    -d "scope=openid ${3:-}"
}

# No `-o /dev/null` (curl.exe on Windows does not know it). 60 s: a route whose service is not running answers 503
# only after Docker Desktop's DNS gives up (~20 s).
http_status() { # http_status <curl args...>
  # A connection failure still prints 000 through -w; `|| true` keeps `set -e` from aborting the whole verify run.
  { curl -s --max-time 60 -w '\n%{http_code}' "$@" || true; } | tail -n 1
}

has_issuer() { grep -q "\"iss\":\"${ISSUER}\"" <<<"$1"; }
has_audience() { grep -Eq "\"aud\":(\"$2\"|\\[[^]]*\"$2\"[^]]*\\])" <<<"$1"; }
has_only_audience() { grep -q "\"aud\":\"$2\"" <<<"$1"; }
has_realm_role() { grep -Eq "\"realm_access\":\\{\"roles\":\\[[^]]*\"$2\"" <<<"$1"; }
has_claim() { grep -q "\"$2\":\"$3\"" <<<"$1"; }
lacks_realm_role() { ! has_realm_role "$1" "$2"; }
is_not() { [[ "$1" != "$2" ]]; }
is() { [[ "$1" == "$2" ]]; }
passed_edge() { [[ "$1" != 401 && "$1" != 403 ]]; } # authenticated: whatever the upstream answers

# Expected topics, derived from the AsyncAPI contract: every channel address + one DLQ per `receive` operation.
expected_topics() {
  awk '
    function flush() {
      if (action == "receive" && chan != "" && svc != "") print map[chan] ".dlq." svc
      action = ""; chan = ""; svc = ""
    }
    /^channels:/   { sec = "ch"; next }
    /^operations:/ { sec = "op"; next }
    /^components:/ { flush(); sec = ""; next }
    sec == "ch" && /^  [A-Za-z0-9]+:[[:space:]]*$/ { key = $1; sub(":", "", key); next }
    sec == "ch" && /^    address:/ { a = $2; gsub("\x27", "", a); if (a !~ /[{]/) { map[key] = a; print a } }
    sec == "op" && /^  [A-Za-z0-9]+:[[:space:]]*$/ { flush(); next }
    sec == "op" && /^    action:/ { action = $2 }
    sec == "op" && /^      \$ref: \x27#\/channels\// && chan == "" { c = $2; gsub("\x27", "", c); sub("#/channels/", "", c); chan = c }
    sec == "op" && /^    x-nabd-service:/ { svc = $2 }
    END { flush() }
  ' "${ASYNCAPI}" | sort -u
}

# Reads one value from deploy/compose/.env (only the keys a check needs; values are never printed).
env_value() {
  sed -n "s/^$1=//p" "${ENV_FILE}" | tail -n 1 | tr -d '\r'
}

cmd_verify() {
  [[ -f "${ENV_FILE}" ]] || { echo "deploy/compose/.env missing: run scripts/dev.sh init"; return 1; }
  local SVC_ORCHESTRATOR_CLIENT_SECRET SVC_MCP_CLIENT_SECRET SVC_AI_CLIENT_SECRET
  SVC_ORCHESTRATOR_CLIENT_SECRET="$(env_value SVC_ORCHESTRATOR_CLIENT_SECRET)"
  SVC_MCP_CLIENT_SECRET="$(env_value SVC_MCP_CLIENT_SECRET)"
  SVC_AI_CLIENT_SECRET="$(env_value SVC_AI_CLIENT_SECRET)"

  echo "== Compose"
  mapfile -t profiles < <(all_profiles_args)
  check "compose.yaml valid (all profiles)" compose "${profiles[@]}" config --quiet
  local service state
  for service in postgres kafka temporal keycloak api-gateway; do
    state="$(docker inspect --format '{{.State.Health.Status}}' "nabd-${service}-1" 2>/dev/null || echo missing)"
    check "${service} is healthy (${state})" is "${state}" healthy
  done
  state="$(docker inspect --format '{{.State.Status}}/{{.State.ExitCode}}' nabd-kafka-init-1 2>/dev/null || echo missing)"
  check "kafka-init completed (${state})" is "${state}" exited/0

  echo "== Keycloak through the gateway"
  local discovery
  discovery="$(curl -s "${GATEWAY}/auth/realms/nabd/.well-known/openid-configuration" || true)"
  check "discovery issuer = ${ISSUER}" grep -q "\"issuer\":\"${ISSUER}\"" <<<"${discovery}"

  local token claims
  token="$(password_token dr.belhadj "${STAFF_PASSWORD}")"
  claims="$(jwt_claims "${token}")"
  check "dr.belhadj: password grant (nabd-e2e) returns a JWT" is_not "${token}" ""
  check "dr.belhadj: iss = ${ISSUER}" has_issuer "${claims}"
  check "dr.belhadj: aud contains nabd-api" has_audience "${claims}" nabd-api
  check "dr.belhadj: realm role medecin" has_realm_role "${claims}" medecin
  check "dr.belhadj: staff_id claim" has_claim "${claims}" staff_id 0190a000-0000-7000-8001-000000000001
  local medecin_token="${token}"

  token="$(password_token ahmed.bensalah "${PATIENT_PASSWORD}" delegate-mcp)"
  claims="$(jwt_claims "${token}")"
  check "ahmed.bensalah: realm role patient" has_realm_role "${claims}" patient
  check "ahmed.bensalah: no realm role medecin" lacks_realm_role "${claims}" medecin
  check "ahmed.bensalah: patient_id claim" has_claim "${claims}" patient_id 0190a000-0000-7000-8000-000000000001
  check "ahmed.bensalah (scope delegate-mcp): aud contains svc-mcp" has_audience "${claims}" svc-mcp
  local patient_token="${token}"

  token="$(access_token -u "svc-orchestrator:${SVC_ORCHESTRATOR_CLIENT_SECRET}" -d grant_type=client_credentials)"
  claims="$(jwt_claims "${token}")"
  check "svc-orchestrator: client credentials return a JWT" is_not "${token}" ""
  check "svc-orchestrator: realm role service" has_realm_role "${claims}" service
  check "svc-orchestrator: aud contains nabd-api" has_audience "${claims}" nabd-api

  token="$(access_token -u "svc-mcp:${SVC_MCP_CLIENT_SECRET}" \
    -d grant_type=urn:ietf:params:oauth:grant-type:token-exchange \
    -d subject_token_type=urn:ietf:params:oauth:token-type:access_token \
    -d "subject_token=${patient_token}" -d audience=nabd-api)"
  claims="$(jwt_claims "${token}")"
  check "svc-mcp: token exchange (RFC 8693) of the patient token" is_not "${token}" ""
  check "exchanged token: aud = nabd-api only" has_only_audience "${claims}" nabd-api
  check "exchanged token: azp = svc-mcp" has_claim "${claims}" azp svc-mcp
  check "exchanged token: patient_id preserved" has_claim "${claims}" patient_id 0190a000-0000-7000-8000-000000000001

  # Delegation chain of the patient assistant: ai-copilot → (exchange, aud svc-mcp) → mcp-server → (exchange) → APIs.
  token="$(password_token ahmed.bensalah "${PATIENT_PASSWORD}" delegate-ai)"
  local ai_token mcp_bound_token
  ai_token="$(access_token -u "svc-ai:${SVC_AI_CLIENT_SECRET}" \
    -d grant_type=urn:ietf:params:oauth:grant-type:token-exchange \
    -d subject_token_type=urn:ietf:params:oauth:token-type:access_token \
    -d "subject_token=${token}" -d scope=delegate-mcp -d audience=svc-mcp)"
  claims="$(jwt_claims "${ai_token}")"
  check "svc-ai: token exchange to audience svc-mcp (aud = svc-mcp only)" has_only_audience "${claims}" svc-mcp
  mcp_bound_token="${ai_token}"
  token="$(access_token -u "svc-mcp:${SVC_MCP_CLIENT_SECRET}" \
    -d grant_type=urn:ietf:params:oauth:grant-type:token-exchange \
    -d subject_token_type=urn:ietf:params:oauth:token-type:access_token \
    -d "subject_token=${ai_token}" -d audience=nabd-api)"
  claims="$(jwt_claims "${token}")"
  check "svc-mcp: re-exchange of the svc-ai token → aud nabd-api, patient_id kept" \
    has_claim "${claims}" patient_id 0190a000-0000-7000-8000-000000000001

  local admin_token
  admin_token="$(password_token admin.nabd "${ADMIN_PASSWORD}")"
  check "admin.nabd: realm role admin" has_realm_role "$(jwt_claims "${admin_token}")" admin

  echo "== Kafka topics (contract: contracts/asyncapi/nabd-events.v1.yaml)"
  local expected actual
  expected="$(expected_topics)"
  actual="$(compose run --rm --no-deps -T --entrypoint /opt/kafka/bin/kafka-topics.sh kafka-init \
    --bootstrap-server kafka:9092 --list 2>/dev/null | tr -d '\r' | grep -v '^__' | sort -u || true)"
  check "broker topics = AsyncAPI channels + DLQs ($(wc -l <<<"${expected}") expected)" is "${actual}" "${expected}"
  if [[ "${actual}" != "${expected}" ]]; then
    diff <(echo "${expected}") <(echo "${actual}") | sed 's/^/        /' || true
  fi

  echo "== Gateway (http://localhost:8000)"
  local code
  code="$(http_status "${GATEWAY}/api/portal/v1/patients")"
  check "GET /api/portal/v1/patients without token → 401 (${code})" is "${code}" 401
  code="$(http_status -H "Authorization: Bearer not-a-jwt" "${GATEWAY}/api/portal/v1/patients")"
  check "GET /api/portal/v1/patients with a forged token → 401 (${code})" is "${code}" 401
  code="$(http_status -H "Authorization: Bearer ${mcp_bound_token}" "${GATEWAY}/api/portal/v1/patients")"
  check "GET /api/portal/v1/patients with a token for another audience (svc-mcp) → 403 (${code})" is "${code}" 403
  code="$(http_status -H "Authorization: Bearer ${medecin_token}" "${GATEWAY}/api/portal/v1/patients")"
  check "GET /api/portal/v1/patients with a medecin token passes the edge (${code}: upstream answer)" passed_edge "${code}"
  code="$(http_status -H "Authorization: Bearer ${medecin_token}" -X POST "${GATEWAY}/soap/cnam")"
  check "POST /soap/cnam with a medecin token → 401 (admin only) (${code})" is "${code}" 401
  code="$(http_status -H "Authorization: Bearer ${admin_token}" -X POST "${GATEWAY}/soap/cnam")"
  check "POST /soap/cnam with an admin token passes the edge (${code})" passed_edge "${code}"
  code="$(http_status -H "Authorization: Bearer ${medecin_token}" -X POST "${GATEWAY}/soap/cnam/soap12")"
  check "POST /soap/cnam/soap12 (SOAP 1.2 port) with a medecin token → 401 (admin only) (${code})" is "${code}" 401
  code="$(http_status -H "Authorization: Bearer ${medecin_token}" -X POST "${GATEWAY}/api/simulator/scenarios/x")"
  check "POST /api/simulator/... with a medecin token → 401 (admin only) (${code})" is "${code}" 401
  code="$(http_status -H "Authorization: Bearer ${patient_token}" -H 'Content-Type: application/json' \
    -d '{"identifiantUnique":"1987654301"}' "${GATEWAY}/api/cnam-json/droits")"
  check "POST /api/cnam-json/droits with a patient token → 401 (staff only) (${code})" is "${code}" 401
  code="$(http_status -H "Authorization: Bearer ${medecin_token}" -H 'Content-Type: application/json' \
    -d '{"identifiantUnique":"bad"}' "${GATEWAY}/api/cnam-json/droits")"
  check "POST /api/cnam-json/droits with an invalid body → 400 (edge validation) (${code})" is "${code}" 400

  echo
  if ((FAILURES)); then
    echo "${FAILURES} check(s) failed."
    return 1
  fi
  echo "All platform checks passed."
}

main() {
  local command="${1:-help}"
  shift || true
  case "${command}" in
    init) cmd_init "$@" ;;
    up) cmd_up "$@" ;;
    down) cmd_down "$@" ;;
    reset) cmd_reset "$@" ;;
    ps) cmd_ps "$@" ;;
    logs) cmd_logs "$@" ;;
    seed) cmd_seed "$@" ;;
    config) cmd_config "$@" ;;
    verify) cmd_verify "$@" ;;
    *) sed -n '2,15p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' ;;
  esac
}

main "$@"
