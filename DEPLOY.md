# OzaBay Deployment Guide

## k3s + Envoy Gateway + Helm + GitHub Actions

This guide explains how to deploy OzaBay using k3s, Envoy Gateway, Helm, and GitHub Actions.

## Architecture

```text
Internet ──▶ Envoy Gateway (ports 80/443) ──▶ HTTPRoutes
                                                  |
                              +-------------------+------------------+
                              |                                      |
                              v                                      v
                     ozabay-frontend                       ozabay-backend
                      (/, /videos)                         (/api, /uploads)
                                                                     |
                                                                     v
                                                               MongoDB Atlas


git push main ──▶ GitHub Actions: Build Images ──▶ GHCR
                                                   |
                                                   v
                                         SSH (user: sumit)
                                                   |
                                                   v
                                             helm upgrade
```

## Project Structure

| Folder | Description | Who Applies It |
|---|---|---|
| `ozabay-backend/helm`, `ozabay-frontend/helm` | Application Helm charts | GitHub Actions, on every push |
| `infra/` | Envoy Gateway, cert-manager, Gateway, permissions, and validation scripts | You, on the server |
| `.github/workflows/` | CI/CD workflows | GitHub Actions |

## Completed Setup

- [x] Created the `sumit` user on the server.
- [x] Configured an SSH key exclusively for GitHub Actions.
- [x] Added the following GitHub repository secrets:
  - `VPS_HOST`
  - `VPS_USER`
  - `VPS_KNOWN_HOSTS`
  - `VPS_SSH_KEY`

The deployment process is divided into three phases:

1. Copy project files to the server.
2. Set up the applications and infrastructure.
3. Deploy the applications.

---

# Phase 1: Copy Project Files to the Server

## 1.1 Clone the Repository on the Server

Run:

```bash
git clone https://github.com/sumit-8125/Ozabay_Site.git ~/ozabay
cd ~/ozabay && ls
```

To update the repository later, run:

```bash
cd ~/ozabay && git pull
```

**Important:** Pushing code to GitHub does not automatically deploy the application until the GitHub variable `DEPLOY_ENABLED` is set to `true`. See Section 3.1.

## 1.2 Check the Server

```bash
cd ~/ozabay
sudo bash infra/check.sh
```

This script does not modify anything on the server.

Each check will return one of the following:

- `OK` — The check passed.
- `..` — Informational message only.
- `FIX` — An issue needs to be addressed.

Resolve the issues marked `FIX` using the relevant sections in Phase 2.

You can safely share the script output because it does not print secret values.

---

# Phase 2: Set Up the Applications and Infrastructure

Perform only the sections that are identified by `check.sh` as requiring a fix. Sections 2.6 onward apply to everyone.

## 2.1 Install k3s (Only If k3s Is Not Already Running)

```bash
sudo mkdir -p /etc/rancher/k3s
sudo cp ~/ozabay/infra/k3s/config.yaml /etc/rancher/k3s/config.yaml
curl -sfL https://get.k3s.io | sudo sh -
sudo kubectl get nodes
```

Expected node status:

```text
STATUS: Ready
```

## 2.2 Disable Traefik on an Existing k3s Installation

Traefik must be disabled because Envoy Gateway will be used instead.

```bash
sudo mkdir -p /etc/rancher/k3s/config.yaml.d

printf 'disable:\n  - traefik\n' | sudo tee /etc/rancher/k3s/config.yaml.d/no-traefik.yaml

sudo systemctl restart k3s
sleep 60

sudo kubectl -n kube-system get pods | grep -i traefik
```

No output should be returned.

### Gateway API CRDs

According to this deployment configuration, k3s v1.37 and later installs Gateway API CRDs through `gateway-api-crd`. The setup script is designed to use those CRDs.

Run `check.sh` again.

If it still reports that the Gateway API CRDs belong to a Helm release named `traefik-crd`, and the cluster does not contain any Gateway or HTTPRoute resources that need to be preserved, remove the old CRDs:

```bash
sudo kubectl get crd -o name | grep gateway.networking.k8s.io | xargs sudo kubectl delete
```

The `setup.sh` script will install the correct version (v1.6) together with Envoy Gateway.

**Warning:** Deleting CRDs can also delete their associated custom resources. Do not run this command if existing Gateway API resources need to be preserved.

## 2.3 Remove an Older cert-manager Installation That Was Not Installed Through Helm

The `setup.sh` script installs cert-manager through Helm with Gateway API support.

If cert-manager was previously installed using another method, such as `kubectl apply`, remove the old installation first.

Follow these steps:

1. Check the cert-manager version in the `check.sh` output.

   For example:

   ```text
   cert-manager-controller:v1.19.1
   ```

2. Review the certificates and issuers listed by `check.sh`.

   If any of them are important or currently in use, stop and share the output before proceeding.

3. If the existing cert-manager installation is no longer needed, remove it using the version currently installed.

   Example using version `v1.19.1`:

   ```bash
   sudo kubectl delete -f https://github.com/cert-manager/cert-manager/releases/download/v1.19.1/cert-manager.yaml

   sudo kubectl get ns cert-manager
   ```

   Wait one or two minutes and check again until the namespace returns `NotFound`.

If cert-manager was installed through a Helm release with a different name, share the output first. That installation requires a different removal procedure.

## 2.4 Remove Old Resources from the `ozabay` Namespace

Resources from a previous deployment may conflict with the new Helm charts, particularly if they were created without Helm.

Remove only the resources explicitly identified by `check.sh` as requiring removal.

Examples:

```bash
sudo kubectl -n ozabay delete deployment <name>
sudo kubectl -n ozabay delete service <name>
sudo kubectl -n ozabay delete ingress <name>
```

**Do not delete Secrets.**

## 2.5 Configure Ports 80/443 and the Firewall

Ports 80 and 443 must be available for Envoy Gateway.

- Stop nginx or Apache if either service is using ports 80 or 443.
- Stop any Docker container that is already using these ports.
- Ports 80 and 443 must be accessible from the internet.
- Do not expose port 6443 (the k3s API) to the public internet.

If UFW is enabled, apply the following rules:

```bash
sudo ufw allow 80,443/tcp
sudo ufw allow from 10.42.0.0/16 to any
sudo ufw allow from 10.43.0.0/16 to any
```

## 2.6 Set Up the Cluster

```bash
cd ~/ozabay
sudo bash infra/setup.sh
```

The script performs the following operations:

- Installs Helm if it is not already installed.
- Installs Envoy Gateway v1.10.0.
- Installs cert-manager v1.21.3 with Gateway API support.
- Creates `main-gateway`.
- Creates the `ozabay` namespace.
- Configures limited permissions for the `sumit` user.
- Creates a kubeconfig for the `sumit` user.

The script is designed to be safe to run again. If it encounters an issue, it stops and explains what needs to be fixed.

## 2.7 Configure Backend Secrets

Create the environment file:

```bash
nano ~/ozabay.env
```

Add your actual production values.

Use one variable per line in the following format:

```text
KEY=value
```

Do not use quotes around values, and do not add spaces before or after the `=` sign.

Use this template:

```dotenv
MONGO_URI=
JWT_SECRET=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REFRESH_TOKEN=
GOOGLE_USER=
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_WEBHOOK_SECRET=
ADMIN_EMAIL=
ADMIN_PASSWORD_HASH=

# Optional: Remove these lines if they are not required.
JWT_REFRESH_SECRET=
EMAIL_FROM=
EMAIL_REPLY_TO=
```

Save the file:

- Press `Ctrl+O`.
- Press `Enter`.
- Press `Ctrl+X` to exit.

Check the variable names without displaying their values:

```bash
cut -d= -f1 ~/ozabay.env
```

Create the Kubernetes Secret:

```bash
sudo kubectl -n ozabay create secret generic ozabay-backend-env --from-env-file=$HOME/ozabay.env
```

Verify that the Secret exists:

```bash
sudo kubectl -n ozabay get secret ozabay-backend-env
```

Delete the temporary environment file:

```bash
shred -u ~/ozabay.env
```

### If the Secret Already Exists

If Kubernetes returns an `already exists` error, update it using:

```bash
sudo kubectl -n ozabay create secret generic ozabay-backend-env \
  --from-env-file=$HOME/ozabay.env \
  --dry-run=client -o yaml | sudo kubectl apply -f -
```

## 2.8 Configure MongoDB Atlas and Perform the Final Checks

In MongoDB Atlas, open **Network Access** and add this IP address:

```text
103.190.54.119
```

Run the final infrastructure check:

```bash
sudo bash infra/check.sh
```

All required checks should return `OK`.

Verify the Gateway:

```bash
sudo kubectl -n gateway get gateway
```

Expected condition:

```text
PROGRAMMED: True
```

Check the Envoy Gateway service:

```bash
sudo kubectl -n envoy-gateway-system get svc
```

The Envoy service should show the server IP address as its `EXTERNAL-IP`.

Finally, verify that the `sumit` user can access Helm:

```bash
sudo -iu sumit helm list
```

An empty Helm release list is acceptable. The command should not return an error.

---

# Phase 3: Application Deployment

## 3.1 Enable the Deployment Switch

Open your GitHub repository:

`sumit-8125/Ozabay_Site`

Navigate to:

**Settings → Secrets and variables → Actions → Variables → New repository variable**

Create the following variable:

| Field | Value |
|---|---|
| Name | `DEPLOY_ENABLED` |
| Value | `true` |

### Trigger the First Deployment

1. Open the **Actions** tab.
2. Select the `backend` workflow.
3. Click **Run workflow**.
4. Select the `main` branch.
5. Click **Run workflow**.
6. Repeat the same steps for the `frontend` workflow.

After this configuration, every push to the `main` branch will automatically trigger deployment.

To disable automatic deployment later, change the variable value to:

```text
false
```

## 3.2 Make GHCR Packages Public (First Deployment Only)

GHCR packages are private by default.

During the first deployment, the deployment step may fail because Kubernetes cannot pull private images. According to this deployment process, Helm will roll back the failed upgrade.

To make the packages public:

1. Open your GitHub profile.
2. Navigate to **Packages**.
3. Open `ozabay_site-backend`.
4. Select **Package settings**.
5. Scroll down to **Danger Zone**.
6. Select **Change visibility**.
7. Change the package visibility to **Public**.

Repeat these steps for:

```text
ozabay_site-frontend
```

The repository owner (`sumit-8125`) must have the required permissions.

After changing the visibility of both packages:

1. Open GitHub Actions.
2. Find the failed backend and frontend workflow runs.
3. Select **Re-run failed jobs** for both.

### Alternative: Keep GHCR Packages Private

If you prefer to keep the packages private:

1. Create a GitHub classic Personal Access Token with `read:packages` permission.
2. On the server, create a Kubernetes Docker registry Secret:

```bash
sudo kubectl -n ozabay create secret docker-registry ghcr-pull \
  --docker-server=ghcr.io \
  --docker-username=<github-user> \
  --docker-password=<token>
```

3. Update both Helm chart files:

```text
ozabay-backend/helm/values.yaml
ozabay-frontend/helm/values.yaml
```

Add:

```yaml
imagePullSecrets:
  - name: ghcr-pull
```

Make sure the Helm charts actually pass this setting to their pod templates.

## 3.3 Test the Deployment Before Configuring DNS

Check the application pods:

```bash
sudo kubectl -n ozabay get pods
```

Both applications should show:

```text
Running
READY 1/1
```

Test the frontend:

```bash
curl -I -H "Host: ozabay.com" http://103.190.54.119/
```

Expected HTTP status:

```text
200
```

Test the backend:

```bash
curl -s -H "Host: ozabay.com" http://103.190.54.119/api/products | head -c 300
```

Expected response: JSON data.

### Test Through a Browser Before DNS Configuration

To test the application through your browser, add the following entries to your laptop's hosts file:

```text
103.190.54.119 ozabay.com www.ozabay.com
```

**Important:** Login will not work over HTTP because production cookies are configured as `secure`. Complete HTTPS configuration in Section 3.4 before testing login functionality.

## 3.4 Configure DNS and HTTPS

### Step 1: Configure DNS

In your DNS provider, create the following A records:

| Hostname | Record Type | Value |
|---|---|---|
| `ozabay.com` | A | `103.190.54.119` |
| `www.ozabay.com` | A | `103.190.54.119` |

Remove the old Vercel record if the domain is no longer intended to point to Vercel.

### Step 2: Enable TLS in the Gateway Configuration

Open:

```text
infra/main-gateway/values.yaml
```

Configure:

```yaml
tls:
  enabled: true

certManager:
  createIssuers: true
  email: "your-email@domain.com"
```

Replace the example email with your actual email address.

After saving the file, run:

```bash
sudo bash infra/setup.sh
```

Also commit the updated configuration to GitHub so that the repository and server remain synchronized.

### Step 3: Verify the TLS Certificate

Run:

```bash
sudo kubectl -n gateway get certificate
```

The certificate should eventually show:

```text
READY: True
```

### Step 4: Update the Application Routes

In both application Helm chart files:

```text
ozabay-backend/helm/values.yaml
ozabay-frontend/helm/values.yaml
```

Change:

```yaml
sectionName: http
```

To:

```yaml
sectionName: https
```

Commit and push the changes to GitHub.

### Step 5: Enable HTTPS Redirection

Open:

```text
infra/main-gateway/values.yaml
```

Set:

```yaml
redirectToHttps: true
```

Then run on the server:

```bash
sudo bash infra/setup.sh
```

**Important:** Between Steps 4 and 5, the website may temporarily return an Envoy 404 response over HTTP. Complete both changes promptly.

---

# Daily Operations

Use the following commands for routine maintenance.

| Task | Command (Run on the Server) |
|---|---|
| Check server configuration | `sudo bash ~/ozabay/infra/check.sh` |
| View application pods | `sudo kubectl -n ozabay get pods` |
| Follow backend logs | `sudo kubectl -n ozabay logs deploy/ozabay-backend -f` |
| View backend deployment history | `sudo -iu sumit helm history ozabay-backend` |
| Roll back the backend | `sudo -iu sumit helm rollback ozabay-backend` |
| Restart backend after a Secret update | `sudo kubectl -n ozabay rollout restart deployment/ozabay-backend` |
| Redeploy without changing code | GitHub → Actions → backend/frontend → Run workflow |
| Upgrade Envoy Gateway | `sudo ENVOY_GATEWAY_VERSION=vX.Y.Z bash infra/setup.sh` |

Before upgrading Envoy Gateway, review the release notes for the target version.

## Updating Backend Secrets

Edit the environment file:

```bash
nano ~/ozabay.env
```

Apply the updated Secret:

```bash
sudo kubectl -n ozabay create secret generic ozabay-backend-env \
  --from-env-file=$HOME/ozabay.env \
  --dry-run=client -o yaml | \
  sudo kubectl apply -f -
```

Restart the backend deployment:

```bash
sudo kubectl -n ozabay rollout restart deployment/ozabay-backend
```

Delete the temporary environment file when finished:

```bash
shred -u ~/ozabay.env
```

---

# Troubleshooting

| Error | Possible Cause / Solution |
|---|---|
| `Host key verification failed` | The `VPS_KNOWN_HOSTS` GitHub secret may be incorrect. |
| `Permission denied (publickey)` | The `VPS_SSH_KEY` secret may be incorrect, or `sumit` may be missing from `AllowUsers` in `sshd_config`. |
| `VPS pe helm nahi hai` | Section 2.6 has not been completed. |
| `invalid ownership metadata` | An old resource may exist in the `ozabay` namespace. Review Section 2.4. |
| Pod shows `ImagePullBackOff` | The GHCR package may be private, or `imagePullSecrets` may be missing or misconfigured. |
| Pod shows `CreateContainerConfigError` | The `ozabay-backend-env` Secret may be missing or incorrectly configured. |
| Backend shows `CrashLoopBackOff` | Inspect logs using `sudo kubectl -n ozabay logs deploy/ozabay-backend`. |
| Error says `... is not defined` | A required environment variable may be missing from the Kubernetes Secret. |
| `MongooseServerSelectionError` | Check whether the server IP has been added to MongoDB Atlas Network Access and verify the MongoDB connection string. |
| Envoy returns 404 | Run `sudo kubectl -n ozabay describe httproute` and inspect the `Accepted` and `ResolvedRefs` conditions. |

---

# Final Deployment Checklist

## Phase 1: Repository Setup

- [ ] Clone the repository on the server.
- [ ] Run `infra/check.sh`.
- [ ] Resolve all required `FIX` items.

## Phase 2: Infrastructure Setup

- [ ] Verify that k3s is running.
- [ ] Disable Traefik if required.
- [ ] Verify Gateway API CRDs.
- [ ] Check the existing cert-manager installation.
- [ ] Resolve conflicting Kubernetes resources.
- [ ] Configure ports 80 and 443.
- [ ] Run `infra/setup.sh`.
- [ ] Create backend environment variables and the Kubernetes Secret.
- [ ] Configure MongoDB Atlas Network Access.
- [ ] Verify the Gateway and Envoy service.

## Phase 3: Application Deployment

- [ ] Set `DEPLOY_ENABLED=true`.
- [ ] Run the backend workflow.
- [ ] Run the frontend workflow.
- [ ] Configure GHCR package access.
- [ ] Verify both application pods.
- [ ] Test frontend and backend endpoints.
- [ ] Configure DNS records.
- [ ] Enable TLS and cert-manager.
- [ ] Verify certificate readiness.
- [ ] Enable HTTPS routes.
- [ ] Enable HTTP-to-HTTPS redirection.

## Expected Final Architecture

```text
                         INTERNET
                            |
                            v
                    DNS: ozabay.com
                            |
                            v
                  Envoy Gateway (80/443)
                            |
                            v
                       HTTPRoutes
                       /        \
                      /          \
                     v            v
             Frontend Service   Backend Service
                     |            |
                     v            v
             Frontend Pods    Backend Pods
                                  |
                                  v
                             MongoDB Atlas


                    GITHUB ACTIONS
                          |
                    Push to main
                          |
                          v
                    Build Docker Images
                          |
                          v
                         GHCR
                          |
                          v
                    SSH as sumit
                          |
                          v
                     Helm Upgrade
                          |
                          v
                     k3s Cluster
```

**Final Result:** OzaBay frontend and backend will run on the k3s cluster. Envoy Gateway will manage incoming HTTP and HTTPS traffic, MongoDB Atlas will provide the database, and GitHub Actions will automate Docker image builds and Helm-based deployments.
