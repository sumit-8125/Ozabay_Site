#!/usr/bin/env bash
# GitHub Actions isse VPS pe "deploy" user ke roop mein chalati hai:
#   ssh vps bash -s -- <release> <namespace> <image-repo> <image-tag> < infra/scripts/helm-deploy.sh
# Chart pehle hi ~/deploy/<release>/helm mein copy ho chuka hota hai.
set -euo pipefail

release="$1"
namespace="$2"
image_repo="$3"
image_tag="$4"
chart="$HOME/deploy/$release/helm"

# k3s ka kubectl KUBECONFIG na mile to root wali /etc/rancher/k3s/k3s.yaml padhta hai
# (jo sumit nahi padh sakta). setup.sh ne limited kubeconfig ~/.kube/config mein rakhi hai.
export KUBECONFIG="${KUBECONFIG:-$HOME/.kube/config}"

command -v helm >/dev/null || { echo "::error::VPS pe helm nahi hai (sudo ./infra/setup.sh chalao)"; exit 1; }
[ -d "$chart" ] || { echo "::error::Chart nahi mila: $chart"; exit 1; }

# Helm 4 mein --atomic ka naya naam --rollback-on-failure hai
if helm version --short 2>/dev/null | grep -q '^v3\.'; then
  rollback_flag="--atomic"
else
  rollback_flag="--rollback-on-failure"
fi

on_fail() {
  echo "::group::Debug: pods aur events"
  kubectl -n "$namespace" get pods -l "app.kubernetes.io/instance=$release" -o wide || true
  kubectl -n "$namespace" get events --sort-by=.lastTimestamp | tail -n 30 || true
  echo "::endgroup::"
  echo "::error::Deploy fail hua, Helm ne pichhla version wapas laga diya. Upar events dekho."
}
trap on_fail ERR

echo "Deploying $release -> $image_repo:$image_tag"
helm upgrade --install "$release" "$chart" \
  --namespace "$namespace" \
  --set image.repository="$image_repo" \
  --set image.tag="$image_tag" \
  --wait --timeout 5m "$rollback_flag" \
  --history-max 10

kubectl -n "$namespace" get deploy,pods -l "app.kubernetes.io/instance=$release" -o wide
