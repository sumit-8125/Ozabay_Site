#!/usr/bin/env bash
# OzaBay — server ki state check karta hai. Kuch BADALTA NAHI (read-only).
#   sudo bash infra/check.sh
# Output share karna safe hai: koi password/secret value print nahi hoti, sirf naam.
set -uo pipefail
export KUBECONFIG=/etc/rancher/k3s/k3s.yaml

[ "$(id -u)" -eq 0 ] || { echo "sudo se chalao: sudo bash infra/check.sh"; exit 1; }

ok()      { printf '  \033[32mOK \033[0m  %s\n' "$*"; }
fix()     { printf '  \033[31mFIX\033[0m  %s\n' "$*"; FIXES=$((FIXES + 1)); }
info()    { printf '  ..   %s\n' "$*"; }
section() { printf '\n== %s\n' "$*"; }
indent()  { sed 's/^/       /'; }
FIXES=0

# ---------------------------------------------------------------------------
section "k3s"
if command -v k3s >/dev/null 2>&1 && kubectl get --raw=/readyz >/dev/null 2>&1; then
  ok "k3s chal raha hai: $(k3s --version 2>/dev/null | head -1)"
  kubectl get nodes -o wide 2>/dev/null | indent
else
  fix "k3s nahi chal raha (DEPLOY.md Phase 2.1)"
  echo; echo "k3s ke bina aage ke checks nahi ho sakte."; exit 1
fi
if grep -rqs "traefik" /etc/rancher/k3s/config.yaml /etc/rancher/k3s/config.yaml.d/ 2>/dev/null; then
  info "k3s config mein traefik ka zikr hai (disable list)"
else
  info "k3s config mein traefik disable nahi likha"
fi

# ---------------------------------------------------------------------------
section "Traefik (band hona chahiye)"
if kubectl -n kube-system get deployment traefik >/dev/null 2>&1; then
  fix "Traefik chal raha hai -> band karo (DEPLOY.md Phase 2.2)"
else
  ok "Traefik band hai"
fi

# ---------------------------------------------------------------------------
section "Gateway API CRDs"
if kubectl get crd gateways.gateway.networking.k8s.io >/dev/null 2>&1; then
  gw_owner="$(kubectl get crd gateways.gateway.networking.k8s.io -o jsonpath='{.metadata.annotations.meta\.helm\.sh/release-name}' 2>/dev/null)"
  gw_ver="$(kubectl get crd gateways.gateway.networking.k8s.io -o jsonpath='{.metadata.annotations.gateway\.networking\.k8s\.io/bundle-version}' 2>/dev/null)"
  if [ "$gw_owner" = "gateway-api-crd" ]; then
    gw_minor="${gw_ver#v1.}"; gw_minor="${gw_minor%%.*}"
    if [[ "$gw_ver" == v1.* && "$gw_minor" =~ ^[0-9]+$ && "$gw_minor" -ge 6 ]]; then
      ok "CRDs $gw_ver k3s ke paas hain (gateway-api-crd). Envoy Gateway inhi ko use karega"
    else
      fix "k3s ke CRDs ($gw_ver) purane hain, Envoy Gateway ko v1.6+ chahiye -> k3s upgrade karo"
    fi
  elif [ -n "$gw_owner" ]; then
    fix "CRDs ($gw_ver) Helm release '$gw_owner' (k3s Traefik) ke paas hain -> DEPLOY.md Phase 2.2"
  else
    ok "CRDs hain ($gw_ver), kisi Helm release ke paas nahi"
  fi
else
  ok "CRDs abhi nahi hain (setup.sh lagayega)"
fi
kubectl get gatewayclass,gateway -A 2>/dev/null | indent

# ---------------------------------------------------------------------------
section "cert-manager"
if kubectl -n cert-manager get deployment cert-manager >/dev/null 2>&1; then
  cm_owner="$(kubectl -n cert-manager get deployment cert-manager -o jsonpath='{.metadata.annotations.meta\.helm\.sh/release-name}' 2>/dev/null)"
  cm_image="$(kubectl -n cert-manager get deployment cert-manager -o jsonpath='{.spec.template.spec.containers[0].image}' 2>/dev/null)"
  if [ "$cm_owner" = "cert-manager" ]; then
    ok "Helm release 'cert-manager' se laga hai ($cm_image) -> setup.sh isi ko upgrade karega"
  else
    fix "pehle se laga hai par Helm release 'cert-manager' se nahi (owner: ${cm_owner:-koi nahi}, $cm_image) -> DEPLOY.md Phase 2.3"
  fi
  info "certificates/issuers jo abhi hain:"
  kubectl get certificates,issuers,clusterissuers -A 2>/dev/null | indent
else
  ok "nahi laga (setup.sh lagayega)"
fi

# ---------------------------------------------------------------------------
section "Envoy Gateway"
if kubectl -n envoy-gateway-system get deployment envoy-gateway >/dev/null 2>&1; then
  ok "laga hai: $(kubectl -n envoy-gateway-system get deployment envoy-gateway -o jsonpath='{.spec.template.spec.containers[0].image}')"
  kubectl -n envoy-gateway-system get svc 2>/dev/null | indent
else
  info "abhi nahi laga (setup.sh lagayega)"
fi

# ---------------------------------------------------------------------------
section "ozabay namespace"
if kubectl get namespace ozabay >/dev/null 2>&1; then
  psa="$(kubectl get namespace ozabay -o jsonpath='{.metadata.labels.pod-security\.kubernetes\.io/enforce}')"
  info "hai (pod security: ${psa:-set nahi})"
  for kind in deployment service ingress; do
    for name in $(kubectl -n ozabay get "$kind" -o name 2>/dev/null); do
      rel="$(kubectl -n ozabay get "$name" -o jsonpath='{.metadata.annotations.meta\.helm\.sh/release-name}' 2>/dev/null)"
      if [ -n "$rel" ]; then
        ok "$name (Helm release: $rel)"
      else
        fix "$name Helm se nahi bana, purana lagta hai -> DEPLOY.md Phase 2.4"
      fi
    done
  done
  if kubectl -n ozabay get secret ozabay-backend-env >/dev/null 2>&1; then
    ok "secret ozabay-backend-env hai ($(kubectl -n ozabay get secret ozabay-backend-env -o go-template='{{len .data}}') keys)"
  else
    info "secret ozabay-backend-env abhi nahi (DEPLOY.md Phase 2.7)"
  fi
else
  info "abhi nahi (setup.sh banayega)"
fi

# ---------------------------------------------------------------------------
section "Server ke port 80/443"
listeners="$(ss -ltnpH 2>/dev/null | awk '$4 ~ /:(80|443)$/')"
if [ -n "$listeners" ]; then
  fix "host pe koi process port 80/443 pakde baitha hai (Envoy ko chahiye) -> DEPLOY.md Phase 2.5"
  echo "$listeners" | indent
else
  ok "host pe port 80/443 khali hain"
fi
if command -v docker >/dev/null 2>&1; then
  dports="$(docker ps --format '{{.Names}} {{.Ports}}' 2>/dev/null | grep -E ':(80|443)->' || true)"
  if [ -n "$dports" ]; then
    fix "Docker container port 80/443 pe hain:"
    echo "$dports" | indent
  else
    info "Docker hai, koi container 80/443 pe nahi"
  fi
fi
if command -v ufw >/dev/null 2>&1; then
  info "ufw: $(ufw status 2>/dev/null | head -1)"
fi

# ---------------------------------------------------------------------------
section "Tools aur deploy user"
if command -v helm >/dev/null 2>&1; then ok "helm: $(helm version --short 2>/dev/null)"; else info "helm nahi hai (setup.sh lagayega)"; fi
if id sumit >/dev/null 2>&1; then
  ok "user sumit hai"
  if [ -s /home/sumit/.ssh/authorized_keys ]; then ok "sumit ki authorized_keys mein $(grep -c . /home/sumit/.ssh/authorized_keys) key"; else fix "sumit ki authorized_keys khaali"; fi
  if [ -s /home/sumit/.kube/config ]; then ok "sumit ki kubeconfig hai"; else info "sumit ki kubeconfig abhi nahi (setup.sh banayega)"; fi
else
  fix "user sumit nahi hai"
fi

# ---------------------------------------------------------------------------
echo
if [ "$FIXES" -eq 0 ]; then
  printf '\033[32mSab theek. Aage badh sakte ho.\033[0m\n'
else
  printf '\033[31m%s cheez(ein) FIX karni hain (upar dekho).\033[0m\n' "$FIXES"
fi
