#!/usr/bin/env bash
# Contract test of patient-portal with Schemathesis against contracts/openapi/patient-portal.v1.yaml.
# Runs the API in the Testing environment (SQLite in-memory, Testing-only JWT key, no Kafka): no container needed.
# Requirements: .NET 10 SDK (DOTNET env var or `dotnet` on PATH), uv (for uvx schemathesis and the token script).
# Usage: services/patient-portal/scripts/contract-test.sh [extra schemathesis options]
set -euo pipefail

SERVICE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if command -v cygpath > /dev/null 2>&1; then
  SERVICE_DIR="$(cygpath -m "$SERVICE_DIR")" # Git Bash on Windows: native tools (dotnet, uv) need Windows paths.
fi
REPO_ROOT="$SERVICE_DIR/../.."
DOTNET="${DOTNET:-dotnet}"
PORT="${PORT:-18083}"
REPORT_DIR="${REPORT_DIR:-$SERVICE_DIR/TestResults/schemathesis}"
CONTRACT="$REPO_ROOT/contracts/openapi/patient-portal.v1.yaml"
TOKEN_SCRIPT="$SERVICE_DIR/scripts/mint_test_token.py"
mkdir -p "$SERVICE_DIR/TestResults"

"$DOTNET" build "$SERVICE_DIR/src/PatientPortal.Api" -c Release --nologo -v quiet

export ASPNETCORE_ENVIRONMENT=Testing
export ASPNETCORE_URLS="http://127.0.0.1:$PORT"
export Database__Provider=Sqlite
export ConnectionStrings__Portal="Data Source=portal-contract-test;Mode=Memory;Cache=Shared"
export Auth__TestSigningKey="nabd-portal-testing-only-signing-key-0123456789"
export Portal__Outbox__Enabled=false
export Portal__Ambulance__SimulateMissions=false
export OTEL_SDK_DISABLED=true

"$DOTNET" "$SERVICE_DIR/src/PatientPortal.Api/bin/Release/net10.0/PatientPortal.Api.dll" > "$SERVICE_DIR/TestResults/portal-contract-test.log" 2>&1 &
API_PID=$!
trap 'kill "$API_PID" 2>/dev/null || true' EXIT

for _ in $(seq 1 60); do
  curl -fsS "http://127.0.0.1:$PORT/health/ready" > /dev/null 2>&1 && break
  sleep 1
done

TOKEN="$(uv run --quiet --no-project --with pyjwt python -I "$TOKEN_SCRIPT")"

uvx schemathesis run "$CONTRACT" \
  --url "http://127.0.0.1:$PORT/api/v1" \
  -H "Authorization: Bearer $TOKEN" \
  --checks all --max-examples 40 --workers 2 --request-timeout 20 --generation-database none \
  --report junit --report-dir "$REPORT_DIR" "$@"
