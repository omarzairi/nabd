#!/usr/bin/env bash
# =====================================================================================================================
# Nabd — deploy the platform into the current Kubernetes namespace
# =====================================================================================================================
#   deploy/k8s/scripts/deploy.sh openshift-sandbox    # Red Hat Developer Sandbox (oc/kubectl logged in)
#   deploy/k8s/scripts/deploy.sh kind                 # kind cluster (CI), reached through a port-forward
#
# Steps: public URLs (Route host on OpenShift) → ConfigMap nabd-public → Secrets → render the overlay with the image
# pins → apply → wait until every workload is ready. Re-running it is safe (kubectl apply, idempotent Secrets).
#
# Environment:
#   IMAGE_REGISTRY     prefix of the Nabd images, e.g. ghcr.io/<owner> → ghcr.io/<owner>/nabd-<service>
#                      (unset: the overlay's local names nabd/<service>:dev)
#   IMAGE_TAG          tag of the Nabd images (default: latest)
#   MIRROR_REGISTRY    prefix of the third-party image mirror, e.g. ghcr.io/<owner>/nabd-mirror (unset: Docker Hub)
#   PUBLIC_URL         public URL (kind default http://localhost:8000; OpenShift: https://<Route host>)
#   GRAFANA_URL        Grafana URL (kind default http://localhost:3000; OpenShift: https://<grafana Route host>)
#   ANTHROPIC_API_KEY  optional LLM key (Secret nabd-llm)
#   GHCR_PULL_TOKEN    optional token to pull private GHCR packages (GHCR_PULL_USER, default "github")
#   ROLLOUT_TIMEOUT    per-workload wait (default 20m: first Keycloak start on a small CPU share is slow)
#   KUBECTL            kubectl or oc (default kubectl)
# =====================================================================================================================
set -euo pipefail

OVERLAY=${1:?usage: deploy.sh <openshift-sandbox|kind>}
SCRIPTS=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
K8S=$(cd "$SCRIPTS/.." && pwd)
KUBECTL=${KUBECTL:-kubectl}
ROLLOUT_TIMEOUT=${ROLLOUT_TIMEOUT:-20m}
export KUBECTL

APPS=(cnam-soap patient-portal clinical-dashboard telemetry integration-hub care-orchestrator ai-copilot mcp-server
      device-simulator web)
INFRA_DEPLOYMENTS=(keycloak api-gateway otel-lgtm kafka-ui)
STATEFULSETS=(postgres kafka temporal)
# Third-party images pulled from Docker Hub (anonymous pull limits are shared by every tenant of a cluster): served
# from the mirror when MIRROR_REGISTRY is set (.github/workflows/delivery.yml copies them).
MIRRORED=(postgres apache/kafka temporalio/temporal apache/apisix grafana/otel-lgtm kafbat/kafka-ui)

log() { printf '\n==> %s\n' "$*"; }

diagnose() {
  log "Deployment failed — state of the namespace"
  "$KUBECTL" get pods -o wide || true
  "$KUBECTL" get events --sort-by=.lastTimestamp | tail -n 40 || true
  # A crash loop shows only as restarts in the events: the reason is in the previous container's output.
  local pod
  for pod in $("$KUBECTL" get pods --no-headers \
      -o custom-columns='NAME:.metadata.name,RESTARTS:.status.containerStatuses[*].restartCount' 2>/dev/null |
      awk '{ n = split($2, r, ","); for (i = 1; i <= n; i++) if (r[i] + 0 > 0) { print $1; break } }'); do
    log "Previous container output of $pod"
    "$KUBECTL" logs "$pod" --all-containers --previous --tail=40 || true
  done
}
trap diagnose ERR

[ -d "$K8S/overlays/$OVERLAY" ] || { echo "unknown overlay: $OVERLAY" >&2; exit 2; }
log "Namespace: $("$KUBECTL" config view --minify -o jsonpath='{..namespace}' 2>/dev/null || echo default)"

# --- 1. Public URLs ---------------------------------------------------------------------------------------------------
case "$OVERLAY" in
  openshift-sandbox)
    log "Routes (their generated host gives the public URL)"
    "$KUBECTL" apply -f "$K8S/overlays/openshift-sandbox/routes.yaml"
    PUBLIC_URL=${PUBLIC_URL:-https://$("$KUBECTL" get route nabd -o jsonpath='{.spec.host}')}
    GRAFANA_URL=${GRAFANA_URL:-https://$("$KUBECTL" get route grafana -o jsonpath='{.spec.host}')}
    ;;
  kind)
    PUBLIC_URL=${PUBLIC_URL:-http://localhost:8000}
    GRAFANA_URL=${GRAFANA_URL:-http://localhost:3000}
    ;;
esac
PUBLIC_URL=${PUBLIC_URL%/}
echo "public URL: $PUBLIC_URL   Grafana: $GRAFANA_URL"

# Temporal UI and Kafka UI have no authentication of their own: the web client links to them through the gateway,
# which requires the `ops` user (basic authentication, password OPS_UI_PASSWORD of nabd-secrets). On kind, the
# public URL is the gateway's port-forward, so the same formula applies.
"$KUBECTL" create configmap nabd-public \
  --from-literal=PUBLIC_URL="$PUBLIC_URL" \
  --from-literal=GRAFANA_URL="$GRAFANA_URL" \
  --from-literal=TEMPORAL_UI_URL="${TEMPORAL_UI_URL:-$PUBLIC_URL/ops/temporal/}" \
  --from-literal=KAFKA_UI_URL="${KAFKA_UI_URL:-$PUBLIC_URL/ops/kafka/}" \
  --from-literal=CORS_ALLOWED_ORIGINS="$PUBLIC_URL" \
  --dry-run=client -o yaml | "$KUBECTL" apply -f -

# --- 2. Secrets -------------------------------------------------------------------------------------------------------
log "Secrets"
bash "$SCRIPTS/bootstrap-secrets.sh"
if [ -n "${GHCR_PULL_TOKEN:-}" ]; then
  "$KUBECTL" create secret docker-registry ghcr-pull --docker-server=ghcr.io \
    --docker-username="${GHCR_PULL_USER:-github}" --docker-password="$GHCR_PULL_TOKEN" \
    --dry-run=client -o yaml | "$KUBECTL" apply -f -
  "$KUBECTL" patch serviceaccount default -p '{"imagePullSecrets":[{"name":"ghcr-pull"}]}'
fi

# --- 3. Render: overlay + image pins ------------------------------------------------------------------------------------
# A throw-away kustomization next to the overlays (relative paths only), git-ignored.
release="$K8S/.release-$OVERLAY"
rm -rf "$release" && mkdir -p "$release"
{
  echo "apiVersion: kustomize.config.k8s.io/v1beta1"
  echo "kind: Kustomization"
  echo "resources:"
  echo "  - ../overlays/$OVERLAY"
  if [ -n "${IMAGE_REGISTRY:-}" ] || [ -n "${MIRROR_REGISTRY:-}" ]; then
    echo "images:"
    if [ -n "${IMAGE_REGISTRY:-}" ]; then
      for app in "${APPS[@]}"; do
        printf '  - name: nabd/%s\n    newName: %s/nabd-%s\n    newTag: "%s"\n' \
          "$app" "${IMAGE_REGISTRY%/}" "$app" "${IMAGE_TAG:-latest}"
      done
    fi
    if [ -n "${MIRROR_REGISTRY:-}" ]; then
      for image in "${MIRRORED[@]}"; do
        printf '  - name: %s\n    newName: %s/%s\n' "$image" "${MIRROR_REGISTRY%/}" "${image##*/}"
      done
    fi
  fi
} >"$release/kustomization.yaml"
"$KUBECTL" kustomize --load-restrictor LoadRestrictionsNone "$release" >"$release/manifests.yaml"
echo "rendered $(grep -c '^kind:' "$release/manifests.yaml") objects → $release/manifests.yaml"

# --- 4. Apply -----------------------------------------------------------------------------------------------------------
log "Apply"
# A Job's pod template is immutable: the finished topic Job is replaced (topic creation is idempotent).
"$KUBECTL" delete job kafka-init --ignore-not-found --wait=true
# Server-side apply: a client-side apply copies each object into an annotation capped at 256 KiB, which the login
# theme ConfigMap (fonts and photo) exceeds. --force-conflicts takes over fields last set by a client-side apply.
"$KUBECTL" apply --server-side --force-conflicts --field-manager=nabd-deploy -f "$release/manifests.yaml"

# --- 5. Wait ------------------------------------------------------------------------------------------------------------
log "Waiting for the platform (up to $ROLLOUT_TIMEOUT per workload)"
for sts in "${STATEFULSETS[@]}"; do
  "$KUBECTL" rollout status "statefulset/$sts" --timeout="$ROLLOUT_TIMEOUT"
done
"$KUBECTL" wait --for=condition=complete job/kafka-init --timeout="$ROLLOUT_TIMEOUT"
for deployment in "${INFRA_DEPLOYMENTS[@]}" "${APPS[@]}"; do
  "$KUBECTL" rollout status "deployment/$deployment" --timeout="$ROLLOUT_TIMEOUT"
done

# --- 6. Realm settings added after the first import -----------------------------------------------------------------
# --import-realm skips a realm that already exists (the sandbox's lives in PostgreSQL), so settings added to
# nabd-realm.json later are applied here, with the same values: login theme and languages. kcadm runs inside the
# Keycloak pod with the pod's own bootstrap-admin variables, expanded there: no credential leaves the pod. Idempotent.
# A look must not block a release: a failure is reported (GitHub Actions annotation too) and the deployment goes on
# with the realm's previous settings.
log "Realm settings (login theme, languages)"
if ! "$KUBECTL" exec deploy/keycloak -c keycloak -- bash -c '
  set -e
  kcadm=/opt/keycloak/bin/kcadm.sh
  "$kcadm" config credentials --config /tmp/kcadm.config --server http://localhost:8080/auth --realm master \
    --user "$KC_BOOTSTRAP_ADMIN_USERNAME" --password "$KC_BOOTSTRAP_ADMIN_PASSWORD" >/dev/null
  trap "rm -f /tmp/kcadm.config" EXIT
  "$kcadm" update realms/nabd --config /tmp/kcadm.config -s loginTheme=nabd -s internationalizationEnabled=true \
    -s "supportedLocales=[\"fr\",\"en\",\"ar\"]" -s defaultLocale=fr
  echo "realm nabd: loginTheme=nabd, languages fr (default), en, ar"'; then
  warning="realm settings not applied (login theme nabd, languages): the realm keeps its previous look; check the bootstrap admin of the keycloak pod, then re-run deploy.sh"
  echo "WARNING: $warning" >&2
  if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::warning title=Keycloak realm settings::$warning"; fi
fi

log "Nabd is up"
echo "  web client + API : $PUBLIC_URL"
echo "  Grafana          : $GRAFANA_URL"
echo "  Kafka UI         : $PUBLIC_URL/ops/kafka/      (user ops, password OPS_UI_PASSWORD of secret/nabd-secrets)"
echo "  Temporal UI      : $PUBLIC_URL/ops/temporal/"
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "url=$PUBLIC_URL" >>"$GITHUB_OUTPUT"
  echo "grafana_url=$GRAFANA_URL" >>"$GITHUB_OUTPUT"
fi
