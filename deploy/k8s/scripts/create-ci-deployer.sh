#!/usr/bin/env bash
# =====================================================================================================================
# Nabd — one-time setup of the identity GitHub Actions deploys with (run it yourself, logged in with `oc login`)
# =====================================================================================================================
# The token you copy from the OpenShift console expires after 24 h. CI uses a ServiceAccount of your namespace
# instead, bound to the `edit` role of that namespace only, with a long-lived token. The script prints the three
# values to store in GitHub (Settings → Secrets and variables → Actions):
#   variable OPENSHIFT_SERVER     API server URL
#   variable OPENSHIFT_NAMESPACE  your sandbox namespace (<user>-dev)
#   secret   OPENSHIFT_TOKEN      the ServiceAccount token
# =====================================================================================================================
set -euo pipefail

KUBECTL=${KUBECTL:-oc}
SA=github-deployer
NAMESPACE=$("$KUBECTL" config view --minify -o jsonpath='{..namespace}')
SERVER=$("$KUBECTL" config view --minify -o jsonpath='{.clusters[0].cluster.server}')

"$KUBECTL" create serviceaccount "$SA" --dry-run=client -o yaml | "$KUBECTL" apply -f -
"$KUBECTL" create rolebinding "$SA-edit" --clusterrole=edit --serviceaccount="$NAMESPACE:$SA" \
  --dry-run=client -o yaml | "$KUBECTL" apply -f -
"$KUBECTL" apply -f - <<EOF
apiVersion: v1
kind: Secret
metadata:
  name: $SA-token
  annotations:
    kubernetes.io/service-account.name: $SA
type: kubernetes.io/service-account-token
EOF

printf 'Waiting for the token'
for _ in $(seq 1 30); do
  token=$("$KUBECTL" get secret "$SA-token" -o jsonpath='{.data.token}' 2>/dev/null | base64 -d)
  [ -n "$token" ] && break
  printf '.'
  sleep 1
done
echo

cat <<EOF

Store these in GitHub → Settings → Secrets and variables → Actions:
  Variables:  OPENSHIFT_SERVER=$SERVER
              OPENSHIFT_NAMESPACE=$NAMESPACE
  Secret:     OPENSHIFT_TOKEN  (printed below — do not commit it)

$token
EOF
