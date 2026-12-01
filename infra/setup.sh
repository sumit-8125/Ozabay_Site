#!/usr/bin/env bash
# OzaBay — cluster ka one-time setup. Server pe repo root se, root ke roop mein chalao:
#   sudo ./infra/setup.sh
#
# Dobara chalana safe hai. infra/main-gateway/values.yaml badalne ke baad (jaise TLS on karna)
# bhi yahi script chalao.
#
# Steps:
#   1. Check: k3s chal raha hai, Traefik band hai
#   2. Helm (missing ho to Helm 4)
#   3. Gateway API + Envoy Gateway CRDs, phir Envoy Gateway controller
#   4. cert-manager (Gateway API support ke saath)
#   5. "ozabay" namespace + CI deploy user ki limited permissions
#   6. main-gateway chart (GatewayClass, Gateway, TLS, redirect)
#   7. deploy user ke liye kubeconfig (sirf "ozabay" namespace)
set -euo pipefail

ENVOY_GATEWAY_VERSION="${ENVOY_GATEWAY_VERSION:-v1.10.0}"
CERT_MANAGER_VERSION="${CERT_MANAGER_VERSION:-v1.21.3}"
INSTALL_CERT_MANAGER="${INSTALL_CERT_MANAGER:-true}"
DEPLOY_USER="${DEPLOY_USER:-sumit}"
APP_NAMESPACE="ozabay"
GATEWAY_NAMESPACE="gateway"

INFRA_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export KUBECONFIG=/etc/rancher/k3s/k3s.yaml

log()  { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33mWARN: %s\033[0m\n' "$*" >&2; }
die()  { printf '\033[1;31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "root se chalao: sudo $0"
[ -f "$KUBECONFIG" ] || die "k3s nahi mila ($KUBECONFIG). DEPLOY.md Phase 2.1 dekho."
command -v kubectl >/dev/null || die "kubectl nahi mila (k3s ke saath aata hai)."
kubectl get --raw=/readyz >/dev/null || die "Kubernetes API jawab nahi de raha. 'systemctl status k3s' dekho."

# ---------------------------------------------------------------------------
log "1/7 Traefik aur Gateway API CRDs check"
if kubectl -n kube-system get deployment traefik >/dev/null 2>&1; then
  die "Traefik abhi chal raha hai. infra/k3s/config.yaml ko /etc/rancher/k3s/config.yaml mein daalo, 'systemctl restart k3s' karo, phir ye script dobara chalao."
fi
echo "OK: Traefik band hai"

# Gateway API CRDs kaun sambhalega?
#   k3s v1.37+ inhe khud lagata hai (system chart "gateway-api-crd"). Tab k3s hi owner rahega,
#   Envoy sirf apne CRDs lagayega. Warna Envoy ka CRD chart Gateway API CRDs bhi lagayega.
version_at_least_1_6() {
  local v="${1#v}" major minor
  major="${v%%.*}"; minor="${v#*.}"; minor="${minor%%.*}"
  [[ "$major" =~ ^[0-9]+$ && "$minor" =~ ^[0-9]+$ ]] || return 1
  [ "$major" -gt 1 ] || { [ "$major" -eq 1 ] && [ "$minor" -ge 6 ]; }
}
GATEWAY_API_BY_K3S=false
if kubectl get crd gateways.gateway.networking.k8s.io >/dev/null 2>&1; then
  crd_owner="$(kubectl get crd gateways.gateway.networking.k8s.io \
    -o jsonpath='{.metadata.annotations.meta\.helm\.sh/release-name}' 2>/dev/null || true)"
  crd_version="$(kubectl get crd gateways.gateway.networking.k8s.io \
    -o jsonpath='{.metadata.annotations.gateway\.networking\.k8s\.io/bundle-version}' 2>/dev/null || true)"
  case "$crd_owner" in
    gateway-api-crd)
      version_at_least_1_6 "$crd_version" \
        || die "k3s ke Gateway API CRDs ($crd_version) purane hain. Envoy Gateway $ENVOY_GATEWAY_VERSION ko v1.6+ chahiye: k3s upgrade karo."
      GATEWAY_API_BY_K3S=true
      echo "OK: Gateway API CRDs $crd_version k3s ke paas hain (gateway-api-crd). Envoy inhi ko use karega."
      ;;
    "")
      echo "OK: Gateway API CRDs ($crd_version) pehle se hain, Envoy inhe update karega."
      ;;
    *)
      die "Gateway API CRDs Helm release '$crd_owner' (shayad k3s Traefik) ke paas hain. DEPLOY.md Phase 2.2 dekho."
      ;;
  esac
else
  echo "OK: Gateway API CRDs abhi nahi hain, Envoy lagayega."
fi

# ---------------------------------------------------------------------------
log "2/7 Helm"
if ! command -v helm >/dev/null; then
  curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-4 | bash
fi
helm version --short

# ---------------------------------------------------------------------------
log "3/7 Envoy Gateway $ENVOY_GATEWAY_VERSION"
# helm upgrade CRDs update nahi karta, isliye CRDs har baar alag se server-side apply hote hain.
# k3s Gateway API CRDs sambhal raha ho to sirf Envoy ke apne CRDs lagte hain.
if [ "$GATEWAY_API_BY_K3S" = "true" ]; then gateway_api_crds=false; else gateway_api_crds=true; fi
helm template eg-crds oci://docker.io/envoyproxy/gateway-crds-helm \
  --version "$ENVOY_GATEWAY_VERSION" \
  --set crds.gatewayAPI.enabled="$gateway_api_crds" \
  --set crds.gatewayAPI.channel=standard \
  --set crds.envoyGateway.enabled=true \
  | kubectl apply --server-side --force-conflicts -f -
# crds.enabled=false: main chart CRDs dobara na lagaye (upar lag chuke hain)
helm upgrade --install eg oci://docker.io/envoyproxy/gateway-helm \
  --version "$ENVOY_GATEWAY_VERSION" \
  --namespace envoy-gateway-system --create-namespace \
  --skip-crds --set crds.enabled=false \
  --wait --timeout 5m
kubectl -n envoy-gateway-system wait --for=condition=Available deployment/envoy-gateway --timeout=5m

# ---------------------------------------------------------------------------
if [ "$INSTALL_CERT_MANAGER" = "true" ]; then
  log "4/7 cert-manager $CERT_MANAGER_VERSION (Gateway API on)"
  if kubectl -n cert-manager get deployment cert-manager >/dev/null 2>&1; then
    cm_owner="$(kubectl -n cert-manager get deployment cert-manager \
      -o jsonpath='{.metadata.annotations.meta\.helm\.sh/release-name}' 2>/dev/null || true)"
    if [ "$cm_owner" != "cert-manager" ]; then
      die "cert-manager pehle se laga hai par Helm release 'cert-manager' se nahi (owner: '${cm_owner:-koi nahi}'). DEPLOY.md Phase 2.3 dekho."
    fi
  fi
  helm upgrade --install cert-manager oci://quay.io/jetstack/charts/cert-manager \
    --version "$CERT_MANAGER_VERSION" \
    --namespace cert-manager --create-namespace \
    --set crds.enabled=true \
    --set config.apiVersion=controller.config.cert-manager.io/v1alpha1 \
    --set config.kind=ControllerConfiguration \
    --set config.enableGatewayAPI=true \
    --wait --timeout 5m
else
  log "4/7 cert-manager skip (INSTALL_CERT_MANAGER=false)"
fi

# ---------------------------------------------------------------------------
log "5/7 Namespace '$APP_NAMESPACE' + deploy permissions"
kubectl apply -f "$INFRA_DIR/rbac/ozabay-namespace.yaml"

# ---------------------------------------------------------------------------
log "6/7 main-gateway chart"
helm upgrade --install main-gateway "$INFRA_DIR/main-gateway" \
  --namespace "$GATEWAY_NAMESPACE" --create-namespace
if ! kubectl -n "$GATEWAY_NAMESPACE" wait --for=condition=Programmed gateway/main-gateway --timeout=3m; then
  warn "Gateway abhi Programmed nahi hua: kubectl -n $GATEWAY_NAMESPACE describe gateway main-gateway"
fi

# ---------------------------------------------------------------------------
log "7/7 '$DEPLOY_USER' user ke liye kubeconfig"
if id "$DEPLOY_USER" >/dev/null 2>&1; then
  token=""
  for _ in $(seq 1 30); do
    token="$(kubectl -n "$APP_NAMESPACE" get secret ozabay-deployer-token \
      -o jsonpath='{.data.token}' 2>/dev/null | base64 -d || true)"
    [ -n "$token" ] && break
    sleep 1
  done
  [ -n "$token" ] || die "ozabay-deployer token nahi bana"

  ca_data="$(kubectl config view --raw -o jsonpath='{.clusters[0].cluster.certificate-authority-data}')"
  user_home="$(getent passwd "$DEPLOY_USER" | cut -d: -f6)"
  user_group="$(id -gn "$DEPLOY_USER")"
  install -d -m 700 -o "$DEPLOY_USER" -g "$user_group" "$user_home/.kube"
  (
    umask 077
    cat > "$user_home/.kube/config" <<EOF
apiVersion: v1
kind: Config
clusters:
  - name: k3s
    cluster:
      server: https://127.0.0.1:6443
      certificate-authority-data: ${ca_data}
users:
  - name: ozabay-deployer
    user:
      token: ${token}
contexts:
  - name: ozabay
    context:
      cluster: k3s
      user: ozabay-deployer
      namespace: ${APP_NAMESPACE}
current-context: ozabay
EOF
  )
  chown "$DEPLOY_USER:$user_group" "$user_home/.kube/config"
  echo "OK: $user_home/.kube/config (sirf '$APP_NAMESPACE' namespace ka access)"
else
  warn "User '$DEPLOY_USER' nahi mila. Pehle user banao, phir ye script dobara chalao."
fi

# ---------------------------------------------------------------------------
log "Status"
if ! kubectl -n "$APP_NAMESPACE" get secret ozabay-backend-env >/dev/null 2>&1; then
  warn "Secret 'ozabay-backend-env' abhi nahi hai. Backend deploy se pehle banao (DEPLOY.md Phase 2.7)."
fi
kubectl get gatewayclass
kubectl -n "$GATEWAY_NAMESPACE" get gateway
kubectl -n "$GATEWAY_NAMESPACE" get certificate 2>/dev/null || true
kubectl -n envoy-gateway-system get svc -l gateway.envoyproxy.io/owning-gateway-name=main-gateway
echo
echo "Setup done."
