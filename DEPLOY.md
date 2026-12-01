# OzaBay: k3s + Envoy Gateway + Helm + GitHub Actions

```
Internet ──▶ Envoy Gateway (port 80/443) ──▶ HTTPRoutes ──▶ ozabay-frontend  (/, /videos)
                                                        └─▶ ozabay-backend   (/api, /uploads) ──▶ MongoDB Atlas
git push main ──▶ GitHub Actions: image build ──▶ GHCR ──▶ SSH (user: sumit) ──▶ helm upgrade
```

| Folder | Kya hai | Kaun apply karta hai |
|---|---|---|
| `ozabay-backend/helm`, `ozabay-frontend/helm` | app ke Helm charts | GitHub Actions, har push pe |
| `infra/` | Envoy Gateway, cert-manager, Gateway, permissions, check | aap, server pe |
| `.github/workflows/` | CI/CD | GitHub |

**Ho chuka hai:**
- [x] Server pe `sumit` user + SSH key (sirf GitHub Actions ke liye)
- [x] GitHub repository secrets: `VPS_HOST`, `VPS_USER`, `VPS_KNOWN_HOSTS`, `VPS_SSH_KEY`

Teen phase mein chalna hai: **files server pe → apps setup → deployment.**

---

# Phase 1: Files server pe

## 1.1 Repo server pe laao

```bash
git clone https://github.com/sumit-8125/Ozabay_Site.git ~/ozabay
cd ~/ozabay && ls
```
Baad mein repo mein kuch badle to server pe: `cd ~/ozabay && git pull`

Push karne se deploy apne aap nahi hota. Jab tak GitHub variable `DEPLOY_ENABLED` = `true` nahi hai, pipeline sirf Docker image banati hai (3.1 dekho).

## 1.2 Server check karo

```bash
cd ~/ozabay
sudo bash infra/check.sh
```
Ye script kuch badalti nahi. Har line `OK`, `..` (sirf jaankari) ya `FIX` hogi. Jo `FIX` aaye, Phase 2 mein uska section karo. Output share karna safe hai, koi secret value print nahi hoti.

---

# Phase 2: Apps setup

Sirf wahi sections karo jo `check.sh` ne `FIX` bataye. 2.6 se aage sabke liye hain.

## 2.1 k3s install (sirf agar k3s nahi chal raha)

```bash
sudo mkdir -p /etc/rancher/k3s
sudo cp ~/ozabay/infra/k3s/config.yaml /etc/rancher/k3s/config.yaml
curl -sfL https://get.k3s.io | sudo sh -
sudo kubectl get nodes        # STATUS: Ready
```

## 2.2 Traefik band karo (pehle se chal rahe k3s pe)

```bash
sudo mkdir -p /etc/rancher/k3s/config.yaml.d
printf 'disable:\n  - traefik\n' | sudo tee /etc/rancher/k3s/config.yaml.d/no-traefik.yaml
sudo systemctl restart k3s
sleep 60
sudo kubectl -n kube-system get pods | grep -i traefik     # kuch nahi aana chahiye
```
k3s v1.37+ Gateway API CRDs khud lagata hai (`gateway-api-crd`). Ye theek hai, `setup.sh` unhi ko use karta hai.
`check.sh` dobara chalao. Gateway API CRDs ab bhi "Helm release 'traefik-crd' ke paas" dikhe, aur cluster mein koi purana Gateway/HTTPRoute rakhna nahi hai, to:
```bash
sudo kubectl get crd -o name | grep gateway.networking.k8s.io | xargs sudo kubectl delete
```
`setup.sh` inhe Envoy ke saath sahi version (v1.6) mein dobara laga dega.

## 2.3 Purana cert-manager (Helm se nahi laga)

`setup.sh` cert-manager ko Helm se lagata hai, Gateway API support ke saath. Pehle se kisi aur tareeke (jaise `kubectl apply`) se laga ho to pehle use hatao.

1. `check.sh` mein cert-manager ka version dekho, jaise `...cert-manager-controller:v1.19.1`.
2. `check.sh` ki certificates/issuers list dekho. Isme kuch kaam ka hai to **ruko aur output bhejo**.
3. Kuch kaam ka nahi hai to (version wahi daalo jo laga hai):
   ```bash
   sudo kubectl delete -f https://github.com/cert-manager/cert-manager/releases/download/v1.19.1/cert-manager.yaml
   sudo kubectl get ns cert-manager       # "NotFound" aane tak 1-2 min ruko
   ```
cert-manager kisi aur naam ke Helm release se laga ho, to output bhejo, alag tareeka hai.

## 2.4 `ozabay` namespace ki purani cheezein

Pichhle kisi setup ki deployment/service/ingress (Helm ke bina bani) Helm charts se takra sakti hain. `check.sh` ne jo naam `FIX` bataye, sirf wahi hatao:
```bash
sudo kubectl -n ozabay delete deployment <naam>
sudo kubectl -n ozabay delete service <naam>
sudo kubectl -n ozabay delete ingress <naam>
```
Secrets mat hatana.

## 2.5 Port 80/443 aur firewall

- Host pe nginx/apache/Docker container port 80/443 pe ho to use band karo. Ye ports Envoy ko chahiye.
- Port 80 aur 443 bahar se khule hone chahiye. 6443 (k3s API) internet pe **mat** kholna.
- ufw on hai to (k3s docs wale rules):
  ```bash
  sudo ufw allow 80,443/tcp
  sudo ufw allow from 10.42.0.0/16 to any
  sudo ufw allow from 10.43.0.0/16 to any
  ```

## 2.6 Cluster setup

```bash
cd ~/ozabay
sudo bash infra/setup.sh
```
Ye karta hai:
- Helm (agar nahi hai)
- Envoy Gateway v1.10.0
- cert-manager v1.21.3 (Gateway API on)
- `main-gateway`
- `ozabay` namespace + `sumit` ki limited permissions
- `sumit` ke liye kubeconfig

Dobara chalana safe hai. Koi cheez gadbad mili to wahin ruk ke batata hai ki kya karna hai.

## 2.7 Backend ke secrets

```bash
nano ~/ozabay.env
```
Asli production values daalo. Ek line, ek variable, `KEY=value`. **Quotes nahi, `=` ke aage-peeche space nahi.**
```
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
# optional (nahi hai to line hata do)
JWT_REFRESH_SECRET=
EMAIL_FROM=
EMAIL_REPLY_TO=
```
Save: `Ctrl+O`, `Enter`. Bahar: `Ctrl+X`. Phir:
```bash
cut -d= -f1 ~/ozabay.env                 # sirf keys ke naam, check ke liye
sudo kubectl -n ozabay create secret generic ozabay-backend-env --from-env-file=$HOME/ozabay.env
sudo kubectl -n ozabay get secret ozabay-backend-env
shred -u ~/ozabay.env
```
Secret pehle se bana ho (`already exists`) to `create` ki jagah ye chalao:
```bash
sudo kubectl -n ozabay create secret generic ozabay-backend-env --from-env-file=$HOME/ozabay.env --dry-run=client -o yaml | sudo kubectl apply -f -
```

## 2.8 Atlas + aakhri check

- **MongoDB Atlas → Network Access:** `103.190.54.119` add karo.
- `sudo bash infra/check.sh` chalao. Saare `OK` aane chahiye.
- Gateway check:
  ```bash
  sudo kubectl -n gateway get gateway                      # PROGRAMMED: True
  sudo kubectl -n envoy-gateway-system get svc             # envoy-... EXTERNAL-IP = server IP
  sudo -iu sumit helm list                                 # error nahi (khaali list theek hai)
  ```

---

# Phase 3: Deployment

## 3.1 Deploy ka switch on karo

1. GitHub → repo → **Settings** → **Secrets and variables** → **Actions** → **Variables** tab → **New repository variable**
   - Name: `DEPLOY_ENABLED`
   - Value: `true`
2. **Actions** → `backend` → **Run workflow** → `main` → **Run workflow**. Phir `frontend` ke liye bhi yahi.

Iske baad har `main` push pe deploy apne aap hoga. Rokna ho to variable ko `false` kar do.

## 3.2 GHCR packages public (sirf pehli baar)

Pehli run mein deploy step **fail hoga**, kyunki GHCR packages private bante hain. Koi nuksan nahi hai, Helm khud rollback karta hai.
1. GitHub profile → **Packages** → `ozabay_site-backend` → **Package settings** → Danger Zone → **Change visibility** → **Public**
2. `ozabay_site-frontend` ke liye bhi yahi karo.
3. Actions mein dono runs pe **Re-run failed jobs**.

Ye permission repo owner (`sumit-8125`) ke paas hai.

Private hi rakhna ho to:
1. `read:packages` wala classic token banao.
2. Server pe: `sudo kubectl -n ozabay create secret docker-registry ghcr-pull --docker-server=ghcr.io --docker-username=<github-user> --docker-password=<token>`
3. Dono `helm/values.yaml` mein `imagePullSecrets: [{ name: ghcr-pull }]` karo.

## 3.3 Test (DNS se pehle)

```bash
sudo kubectl -n ozabay get pods                                                  # dono Running, READY 1/1
curl -I -H "Host: ozabay.com" http://103.190.54.119/                             # 200 (frontend)
curl -s -H "Host: ozabay.com" http://103.190.54.119/api/products | head -c 300    # JSON (backend)
```
Browser mein dekhna ho to laptop ki hosts file mein `103.190.54.119 ozabay.com www.ozabay.com` daalo.
**Login HTTP pe kaam nahi karega.** Production cookies `secure` hain, ye 3.4 ke baad chalega.

## 3.4 DNS + HTTPS

1. DNS: `ozabay.com` aur `www.ozabay.com` ka A record → `103.190.54.119` (Vercel wala hatao).
2. `infra/main-gateway/values.yaml` mein ye set karo, phir server pe `sudo bash infra/setup.sh` chalao. Repo mein bhi commit karo, taaki dono jagah same rahe.
   ```yaml
   tls:
     enabled: true
   certManager:
     createIssuers: true
     email: "aapka-email@domain.com"
   ```
3. `sudo kubectl -n gateway get certificate` → `READY: True` (1-2 min).
4. Dono `helm/values.yaml` mein `sectionName: http` ko `sectionName: https` karo → push.
5. `infra/main-gateway/values.yaml` mein `redirectToHttps: true` → server pe `sudo bash infra/setup.sh`.

Step 4 aur 5 ke beech kuch minute HTTP pe 404 aa sakta hai, isliye dono jaldi-jaldi karna.

---

## Roz ka kaam

| Kaam | Command (server pe) |
|---|---|
| Server check | `sudo bash ~/ozabay/infra/check.sh` |
| Pods | `sudo kubectl -n ozabay get pods` |
| Backend logs | `sudo kubectl -n ozabay logs deploy/ozabay-backend -f` |
| Deploy history | `sudo -iu sumit helm history ozabay-backend` |
| Pichhla version wapas | `sudo -iu sumit helm rollback ozabay-backend` |
| Secret badla | 2.7 wala `--dry-run=client ... \| sudo kubectl apply -f -`, phir `sudo kubectl -n ozabay rollout restart deploy/ozabay-backend` |
| Bina code badle redeploy | GitHub → Actions → backend/frontend → **Run workflow** |
| Envoy Gateway upgrade | `sudo ENVOY_GATEWAY_VERSION=vX.Y.Z bash infra/setup.sh` (release notes pehle padho) |

## Problem aaye to

| Error | Wajah / fix |
|---|---|
| `Host key verification failed` | `VPS_KNOWN_HOSTS` secret galat |
| `Permission denied (publickey)` | `VPS_SSH_KEY` galat, ya `sshd_config` ke `AllowUsers` mein `sumit` nahi |
| `VPS pe helm nahi hai` | 2.6 nahi chala |
| `invalid ownership metadata` | `ozabay` mein purani cheez padi hai (2.4) |
| Pod `ImagePullBackOff` | GHCR package private hai (3.2) |
| Pod `CreateContainerConfigError` | `ozabay-backend-env` secret nahi bana (2.7) |
| Backend `CrashLoopBackOff` | `sudo kubectl -n ozabay logs deploy/ozabay-backend`: `... is not defined` = secret mein key missing; `MongooseServerSelectionError` = Atlas mein IP add nahi |
| Site pe Envoy ka 404 | `sudo kubectl -n ozabay describe httproute`, Accepted/ResolvedRefs dekho |
| Envoy service EXTERNAL-IP `<pending>` | port 80/443 pe kuch aur chal raha hai (2.5) |
| Video beech mein ruk jaati hai | HTTPRoute timeouts dekho (`/videos`, `/api/products/media` = `0s`) |
