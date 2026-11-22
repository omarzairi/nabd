#!/usr/bin/env bash
# =====================================================================================================================
# Nabd — Kafka topic provisioning (one-shot, idempotent)
# =====================================================================================================================
# Source of truth: contracts/asyncapi/nabd-events.v1.yaml (design spec §6.6).
#   * one topic per AsyncAPI channel, with the channel's Kafka binding (partitions, replicas, retention.ms);
#   * one Dead Letter Channel `<topic>.dlq.<consumer>` per AsyncAPI `receive` operation (consumer = Kafka group id).
# The broker runs with auto.create.topics.enable=false, so a misspelled topic in a service fails fast instead of
# silently creating a new topic.
#
# Runs in the `kafka-init` container (apache/kafka image, which ships kafka-topics.sh). Re-running is a no-op:
# existing topics are left untouched. Exit code is non-zero if the broker is unreachable or a creation fails.
# =====================================================================================================================
set -euo pipefail

BOOTSTRAP="${KAFKA_BOOTSTRAP:-kafka:9092}"
KAFKA_BIN="${KAFKA_BIN:-/opt/kafka/bin}"
WAIT_SECONDS="${KAFKA_WAIT_SECONDS:-120}"
# Each kafka-topics.sh call starts a JVM (~3 s): creations run a few at a time.
PARALLELISM="${KAFKA_INIT_PARALLELISM:-4}"

DAY_MS=86400000
REPLICATION_FACTOR=1 # single-node KRaft cluster on a laptop

# <topic>|<partitions>|<retention.ms> — values copied from each channel's `bindings.kafka`.
TOPICS=(
  "nabd.telemetry.vitals.v1|3|$((1 * DAY_MS))"
  "nabd.telemetry.alerts.v1|3|$((7 * DAY_MS))"
  "nabd.ai.anomalies.v1|3|$((7 * DAY_MS))"
  "nabd.portal.appointments.v1|3|$((7 * DAY_MS))"
  "nabd.portal.dispatches.v1|3|$((7 * DAY_MS))"
  "nabd.care.interventions.v1|3|$((7 * DAY_MS))"
  "nabd.care.commands.v1|3|$((7 * DAY_MS))"
)

# Dead Letter Channels: low volume, inspected by operators → 1 partition, kept 14 days.
DLQ_PARTITIONS=1
DLQ_RETENTION_MS=$((14 * DAY_MS))
DLQS=(
  "nabd.telemetry.vitals.v1.dlq.ai-copilot"
  "nabd.telemetry.alerts.v1.dlq.care-orchestrator"
  "nabd.telemetry.alerts.v1.dlq.clinical-dashboard"
  "nabd.ai.anomalies.v1.dlq.clinical-dashboard"
  "nabd.portal.appointments.v1.dlq.clinical-dashboard"
  "nabd.portal.dispatches.v1.dlq.clinical-dashboard"
  "nabd.care.interventions.v1.dlq.clinical-dashboard"
  "nabd.care.commands.v1.dlq.care-orchestrator"
)

topics_cli() {
  "${KAFKA_BIN}/kafka-topics.sh" --bootstrap-server "${BOOTSTRAP}" "$@"
}

log() {
  printf '%s create-topics: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

wait_for_broker() {
  local deadline=$((SECONDS + WAIT_SECONDS))
  until topics_cli --list >/dev/null 2>&1; do
    if ((SECONDS >= deadline)); then
      log "broker ${BOOTSTRAP} unreachable after ${WAIT_SECONDS}s"
      return 1
    fi
    sleep 2
  done
}

create_topic() {
  local name="$1" partitions="$2" retention_ms="$3"
  topics_cli --create --if-not-exists \
    --topic "${name}" \
    --partitions "${partitions}" \
    --replication-factor "${REPLICATION_FACTOR}" \
    --config cleanup.policy=delete \
    --config "retention.ms=${retention_ms}" >/dev/null
  log "created  ${name} (partitions=${partitions}, retention.ms=${retention_ms})"
}

PIDS=()
FAILED=0

# Waits for the running creations; remembers any failure without aborting the others.
drain() {
  local pid
  for pid in "${PIDS[@]}"; do
    wait "${pid}" || FAILED=1
  done
  PIDS=()
}

schedule() {
  local name="$1" partitions="$2" retention_ms="$3"
  if grep -qxF "${name}" <<<"${EXISTING}"; then
    log "exists   ${name}"
    return 0
  fi
  create_topic "${name}" "${partitions}" "${retention_ms}" &
  PIDS+=("$!")
  if ((${#PIDS[@]} >= PARALLELISM)); then
    drain
  fi
}

main() {
  log "waiting for broker ${BOOTSTRAP}"
  wait_for_broker
  EXISTING="$(topics_cli --list)"

  local entry name partitions retention_ms
  for entry in "${TOPICS[@]}"; do
    IFS='|' read -r name partitions retention_ms <<<"${entry}"
    schedule "${name}" "${partitions}" "${retention_ms}"
  done
  for name in "${DLQS[@]}"; do
    schedule "${name}" "${DLQ_PARTITIONS}" "${DLQ_RETENTION_MS}"
  done
  drain

  if ((FAILED)); then
    log "at least one topic could not be created"
    return 1
  fi
  log "topics now on the broker:"
  topics_cli --list | grep -v '^__' | sed 's/^/  /'
}

main "$@"
