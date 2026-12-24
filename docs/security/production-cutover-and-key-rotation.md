# Edu_core Production Cutover, CI/CD & Zero-Downtime Key Rotation Runbook

Baseline release: `prod-ready-v1` (`8edd094` on `origin/main`).

> [!IMPORTANT]
> This runbook has been verified against the actual `Edu_core` codebase:
> - Uses the **split PQC env var names** defined in [backend/.env.example](../../backend/.env.example) (not JSON blobs).
> - Uses the exact backend test path `src/lib/__tests__/serverAuth.test.ts`.
> - Uses the canonical `pqc-sig-v1` JSON payload fields (`v`, `digestHex`, `ed25519SignatureB64`, `mlDsa65SignatureB64`) enforced by `POST /api/security/verify-proof`.

---

## 0. Staging-to-Production Cutover Sequence

1. **Lock Down Ingress & Edge WAF First**
   - Strip incoming `x-middleware-subrequest` headers unconditionally at Cloudflare, AWS ALB, or Nginx before traffic reaches `educore-frontend` (`next@14.2.25`).
   - Set `TRUST_PROXY_HOPS` on `educore-backend` to match exact reverse-proxy depth (`1` behind a single ALB/Render proxy, `2` behind Cloudflare + ALB).
2. **Provision Fresh Production Secrets**
   - Generate fresh high-entropy keys in AWS Secrets Manager or Render Secret Files—never reuse local `.env` values.
3. **Wire Data, Pooling & Redis Security**
   - Run `database/Dockerfile` migrations using `MIGRATION_DATABASE_URL` (schema owner).
   - Connect `educore-backend` (`dist/server.js` and `dist/worker.js`) through RDS Proxy / PgBouncer using `schoolmitra_app` (`NOSUPERUSER`, `NOBYPASSRLS`).
   - Enable TLS (`rediss://`) + Redis AUTH inside a private VPC subnet so `@fastify/rate-limit`, BullMQ queues, and session revocations share state across backend replicas.
4. **Roll Out in Two Passes (PQC Object Encryption Last)**
   - **Pass 1 (`PQC_OBJECT_ENCRYPTION_ENABLED=false`, `NODE_ENV=production`):** Verify `GET /api/health`, `HS512` login cookies across Next.js Edge and Fastify, `POST /api/profile/change-password`, and `GET /api/security/pqc-manifest` (`configured: true`).
   - **Pass 2 (`PQC_OBJECT_ENCRYPTION_ENABLED=true` in staging):** Upload both a profile avatar and a staff PDF, hard-refresh, confirm the avatar loads via direct presigned URL while the PDF streams cleanly through `/api/files?key=...`, and verify a TC proof via `POST /api/security/verify-proof`.
5. **Split Into 3 Repositories When Staging Is Green**
   - Run the `git subtree split` commands from [SEPARATE_REPOS_GUIDE.md](../../SEPARATE_REPOS_GUIDE.md) at tag `prod-ready-v1` to push `educore-data`, `educore-backend`, and `educore-frontend`.

> [!NOTE]
> **2FA Recovery:** An admin-gated `account.adminResetTotp` procedure is available for `SUPER_ADMIN`, `SCHOOL_ADMIN`, `PRINCIPAL`, and `HR_MANAGER` to clear a locked-out user's TOTP secret, bump `sessionVersion`, revoke refresh tokens, and record an audit log event (`TENANT_TOTP_RESET_BY_ADMIN`).

---

## 1. Edge WAF & Reverse Proxy Rules

### Cloudflare WAF & Transform Rules

1. **WAF Custom Rule (Primary Hard Block)**
   - Expression: `any(lower(http.request.headers.names[*])[*] eq "x-middleware-subrequest")`
   - Action: `Block` (HTTP `403`)
2. **Transform Rule (Defense-in-Depth Strip)**
   - Expression: `true` → **Remove** header `x-middleware-subrequest`
3. **Edge Rate-Limiting Rule**
   - Expression:
     ```text
     (http.request.method eq "POST" and (
       http.request.uri.path eq "/api/auth/login" or
       http.request.uri.path eq "/api/auth/reset-password" or
       http.request.uri.path eq "/api/security/verify-proof" or
       starts_with(http.request.uri.path, "/api/apply/") or
       starts_with(http.request.uri.path, "/api/verify-tc/")
     ))
     ```
   - Threshold: `20` requests / `60` seconds / IP → `Block` for `60` seconds.

### Nginx Reverse Proxy Config (`/etc/nginx/conf.d/schoolmitra.conf`)

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

upstream educore_frontend {
    server 127.0.0.1:3000;
    keepalive 64;
}

upstream educore_backend {
    server 127.0.0.1:4000;
    keepalive 64;
}

server {
    listen 443 ssl http2;
    server_name app.schoolmitra.in;

    ssl_protocols TLSv1.3 TLSv1.2;
    ssl_prefer_server_ciphers off;
    server_tokens off;

    if ($http_x_middleware_subrequest != "") {
        return 403;
    }

    client_max_body_size 6m;
    proxy_http_version 1.1;

    proxy_set_header x-middleware-subrequest "";
    proxy_set_header x-tenant-id "";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;

    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header Referrer-Policy "no-referrer" always;

    location = /api/security/verify-proof {
        client_max_body_size 32k;
        proxy_pass http://educore_backend;
    }

    location ^~ /trpc/ {
        proxy_pass http://educore_backend;
        proxy_read_timeout 30s;
    }

    location ^~ /api/webhooks/ {
        client_max_body_size 1m;
        proxy_pass http://educore_backend;
        proxy_read_timeout 30s;
    }

    location / {
        proxy_pass http://educore_frontend;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_read_timeout 60s;
    }
}
```

---

## 2. Production Secret & PQC Key Generation

### Core Symmetric & Session Secrets

```bash
# 1. Session JWT signing secret (64 bytes = 512-bit entropy for HS512)
#    MUST match identically in educore-frontend AND educore-backend ONLY.
echo "AUTH_SECRET=$(openssl rand -hex 64)"

# 2. Active AES-256-GCM PII Keyring (32-byte key per version ID)
echo "ENCRYPTION_KEYRING=k1:$(openssl rand -hex 32)"

# 3. Database Tenant Capability HMAC-SHA512 Keyring
echo "DATABASE_TENANT_HMAC_KEYRING=t1:$(openssl rand -hex 64)"

# 4. Transfer Certificate 256-bit HMAC secret (educore-backend only)
echo "TC_VERIFICATION_HMAC_SECRET=$(openssl rand -hex 32)"

# 5. Super-Admin Impersonation token secret (educore-backend only)
echo "IMPERSONATION_SECRET=$(openssl rand -hex 64)"

# 6. Redis/Valkey strong AUTH password
echo "REDIS_PASSWORD=$(openssl rand -base64 36 | tr -d '/+=')"
```

### Hybrid Post-Quantum Keypairs (`ML-DSA-65 + Ed25519` & `ML-KEM-768 + X25519`)

Emits the exact **split environment variable names** consumed by `backend/.env.example` and `backend/src/lib/pqc/pqcSuite.ts`:

```bash
pnpm --filter @schoolmitra/backend exec tsx -e '
import { generateMlDsa65Keypair, generateMlKem768Keypair } from "./src/lib/pqc/pqcSuite.ts";

const sig = generateMlDsa65Keypair("pqc-sig-2026-01");
const kem = generateMlKem768Keypair("pqc-kem-2026-01");

console.log("# Store PRIVATE/SECRET keys strictly in Secrets Manager (educore-backend only)");
console.log("PQC_SIGNING_KEY_ID=" + sig.keyId);
console.log("PQC_ED25519_PUBLIC_KEY_PEM=" + JSON.stringify(sig.ed25519PublicKeyPem));
console.log("PQC_ED25519_PRIVATE_KEY_PEM=" + JSON.stringify(sig.ed25519PrivateKeyPem));
console.log("PQC_MLDSA65_PUBLIC_KEY_B64=" + sig.mlDsa65PublicKeyB64);
console.log("PQC_MLDSA65_SECRET_KEY_B64=" + sig.mlDsa65SecretKeyB64);
console.log("PQC_KEM_KEY_ID=" + kem.keyId);
console.log("PQC_X25519_PUBLIC_KEY_B64=" + kem.x25519PublicKeyB64);
console.log("PQC_X25519_PRIVATE_KEY_PEM=" + JSON.stringify(kem.x25519PrivateKeyPem));
console.log("PQC_MLKEM768_PUBLIC_KEY_B64=" + kem.mlKem768PublicKeyB64);
console.log("PQC_MLKEM768_SECRET_KEY_B64=" + kem.mlKem768SecretKeyB64);
'
```

### Secret Boundary Map (Least Privilege)

| Secret / Env Variable | `educore-data` | `educore-backend` | `educore-frontend` |
| --- | --- | --- | --- |
| `MIGRATION_DATABASE_URL` (schema owner) | **Yes** | No | No |
| `DATABASE_URL` (`schoolmitra_app`, `NOBYPASSRLS`) | Test only | **Yes** | No |
| `AUTH_SECRET` (`>=64B`) | No | **Yes** | **Yes (Identical)** |
| `ENCRYPTION_KEYRING` / `DATABASE_TENANT_HMAC_KEYRING` | No | **Yes** | No |
| `PQC_ED25519_*`, `PQC_MLDSA65_*`, `PQC_X25519_*`, `PQC_MLKEM768_*` | No | **Yes** | No |
| `REDIS_URL` (`rediss://...` with AUTH) | No | **Yes** | No |
| `TRUST_PROXY_HOPS` (`1` or `2`) | No | **Yes** | No |

---

## 3. Standalone GitHub Actions CI/CD Workflows

Deployment order across the 3 detached repos: **`educore-data` → `educore-backend` → `educore-frontend`**.

### Repo 1: `educore-data/.github/workflows/ci-cd.yml`

```yaml
name: Data Tier CI/CD
on:
  push: { branches: [main] }
  pull_request: { branches: [main] }
permissions:
  contents: read
  packages: write
jobs:
  verify-data:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:16-alpine
        env:
          POSTGRES_USER: postgres
          POSTGRES_PASSWORD: ci_postgres_password
          POSTGRES_DB: educore_ci
        ports: ["5432:5432"]
        options: >-
          --health-cmd pg_isready --health-interval 10s --health-timeout 5s --health-retries 5
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: |
          pnpm run type-check
          pnpm run build
      - name: Provision NOBYPASSRLS runtime role & run migrations
        env:
          MIGRATION_DATABASE_URL: postgresql://postgres:ci_postgres_password@127.0.0.1:5432/educore_ci
        run: |
          pnpm run migrate
          psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -c "
            CREATE ROLE schoolmitra_app LOGIN PASSWORD 'ci_app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
            GRANT USAGE ON SCHEMA public TO schoolmitra_app;
            GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO schoolmitra_app;
            GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO schoolmitra_app;
          "
      - name: Run crypto, tenant & RLS verification tests
        env:
          DATABASE_URL: postgresql://schoolmitra_app:ci_app_password@127.0.0.1:5432/educore_ci
          ENCRYPTION_KEYRING: k1:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
          DATABASE_TENANT_HMAC_KEYRING: t1:fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210
        run: pnpm test

  migrate-production:
    if: github.ref == 'refs/heads/main' && github.event_name == 'push'
    needs: verify-data
    runs-on: ubuntu-latest
    environment: production
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - name: Apply Drizzle migrations (Schema Owner)
        env:
          DATABASE_URL: ${{ secrets.MIGRATION_DATABASE_URL }}
        run: pnpm run migrate
```

### Repo 2: `educore-backend/.github/workflows/ci-cd.yml`

```yaml
name: Backend API & Worker CI/CD
on:
  push: { branches: [main] }
  pull_request: { branches: [main] }
permissions:
  contents: read
  packages: write
jobs:
  test-and-audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - name: Crypto Policy Gate
        run: |
          if [ -f scripts/audit-crypto-policy.mjs ]; then node scripts/audit-crypto-policy.mjs; fi
      - run: |
          pnpm run type-check
          pnpm run build
      - name: Security, PQC & HTTP Vitest Suites
        env:
          NODE_ENV: test
          AUTH_SECRET: ci_test_secret_64_bytes_minimum_0123456789abcdef0123456789abcdef0123456789
          ENCRYPTION_KEYRING: k1:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
          TC_VERIFICATION_HMAC_SECRET: ci_tc_hmac_secret_32_bytes_0123456789abcdef
        run: pnpm exec vitest run --no-file-parallelism src/lib/pqc/__tests__/pqcSuite.test.ts src/server/__tests__/httpServer.test.ts src/lib/__tests__/serverAuth.test.ts

  build-and-push:
    if: github.ref == 'refs/heads/main' && github.event_name == 'push'
    needs: test-and-audit
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: docker/login-action@v3
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}
      - uses: docker/build-push-action@v6
        with:
          context: .
          file: ./Dockerfile
          push: true
          tags: |
            ghcr.io/${{ github.repository }}:sha-${{ github.sha }}
            ghcr.io/${{ github.repository }}:latest

  deploy-and-verify:
    if: github.ref == 'refs/heads/main' && github.event_name == 'push'
    needs: build-and-push
    runs-on: ubuntu-latest
    environment: production
    steps:
      - run: |
          curl -fsS -X POST "${{ secrets.BACKEND_API_DEPLOY_HOOK }}"
          curl -fsS -X POST "${{ secrets.BACKEND_WORKER_DEPLOY_HOOK }}"
      - run: |
          sleep 20
          curl -fsS "${{ secrets.PROD_BACKEND_URL }}/api/health"
          curl -fsS "${{ secrets.PROD_BACKEND_URL }}/api/security/pqc-manifest" | grep -q '"configured":true'
```

### Repo 3: `educore-frontend/.github/workflows/ci-cd.yml`

```yaml
name: Frontend Web & PWA CI/CD
on:
  push: { branches: [main] }
  pull_request: { branches: [main] }
permissions:
  contents: read
  packages: write
jobs:
  verify-frontend:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: |
          pnpm run lint
          pnpm run type-check
      - run: pnpm exec vitest run src/lib/__tests__/authSessionEdge.test.ts
      - name: Production Next.js Build (Zero Backend Secrets)
        env:
          NEXT_PUBLIC_APP_URL: ${{ vars.NEXT_PUBLIC_APP_URL || 'https://app.schoolmitra.in' }}
          BACKEND_INTERNAL_URL: http://127.0.0.1:4000
        run: pnpm run build

  build-and-push:
    if: github.ref == 'refs/heads/main' && github.event_name == 'push'
    needs: verify-frontend
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: docker/login-action@v3
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}
      - uses: docker/build-push-action@v6
        with:
          context: .
          file: ./Dockerfile
          push: true
          build-args: |
            NEXT_PUBLIC_APP_URL=${{ vars.NEXT_PUBLIC_APP_URL }}
          tags: |
            ghcr.io/${{ github.repository }}:sha-${{ github.sha }}
            ghcr.io/${{ github.repository }}:latest

  deploy-and-verify:
    if: github.ref == 'refs/heads/main' && github.event_name == 'push'
    needs: build-and-push
    runs-on: ubuntu-latest
    environment: production
    steps:
      - run: curl -fsS -X POST "${{ secrets.FRONTEND_DEPLOY_HOOK }}"
      - name: Post-Deploy Security Header & Bypass Smoke Test
        run: |
          sleep 20
          if curl -sI "${{ secrets.PROD_FRONTEND_URL }}/login" | grep -iq "^x-powered-by:"; then
            echo "FAIL: X-Powered-By header leaked"
            exit 1
          fi
          STATUS=$(curl -s -o /dev/null -w "%{http_code}" -H "x-middleware-subrequest: middleware" "${{ secrets.PROD_FRONTEND_URL }}/dashboard")
          echo "Bypass probe HTTP status: $STATUS"
          if [ "$STATUS" != "403" ] && [ "$STATUS" != "307" ]; then
            echo "FAIL: Unexpected status $STATUS for x-middleware-subrequest probe"
            exit 1
          fi
```

---

## 4. Zero-Downtime Key Rotation Summary

All five cryptographic layers follow **Expand → Switch Primary → Drain / Re-Wrap → Contract**:

| Key / Keyring | Cryptographic Role | Services | Routine Cadence | Retention Rule |
| --- | --- | --- | --- | --- |
| `AUTH_SECRET` | `HS512` (`HS256` legacy) JWT cookies | `frontend`, `backend` | 90 days | Drop after TTL (60+ min) |
| `ENCRYPTION_KEYRING` | `v2`/`v3` AES-256-GCM PII & BullMQ envelopes | `backend` | 180 days | Drain DB backfill to `0` old rows; archive offline for PITR |
| `DATABASE_TENANT_HMAC_KEYRING` | `HMAC-SHA512` RLS tenant capability tokens | `backend` | 90–180 days | Drop after max request/job timeout (10 min) |
| `PQC_X25519_*` + `PQC_MLKEM768_*` | Hybrid KEM DEK wrapping for S3 objects | `backend` | 180–365 days | Keep old private key until all S3 objects are re-wrapped; archive offline |
| `PQC_ED25519_*` + `PQC_MLDSA65_*` | Hybrid signatures (TCs, exports, audit chains) | `backend` | 365 days | Destroy **private** key after rollout; keep **public** key permanently |

### Post-Rotation Production Smoke Verification

Uses the exact canonical `pqc-sig-v1` schema enforced by `POST /api/security/verify-proof`:

```bash
PROD_API="https://api.schoolmitra.in"

curl -fsS "${PROD_API}/api/health" | jq .

MANIFEST=$(curl -fsS "${PROD_API}/api/security/pqc-manifest")
echo "$MANIFEST" | jq '{configured, activeKeyId, mode}'
if echo "$MANIFEST" | grep -Eqi "privateKey|secretKey"; then
  echo "CRITICAL: Private key field detected in public manifest!"
  exit 1
fi

# Canonical pqc-sig-v1 tamper check (expects HTTP 200 with valid:false)
curl -fsS -X POST "${PROD_API}/api/security/verify-proof" \
  -H "Content-Type: application/json" \
  -d '{"payload":"smoke","proof":{"v":"pqc-sig-v1","suite":"Ed25519+ML-DSA-65","keyId":"invalid","digestAlg":"SHA-512","digestHex":"00","domain":"official-document","ed25519SignatureB64":"AA==","mlDsa65SignatureB64":"AA==","signedAt":"2026-12-25T00:00:00.000Z"}}' | jq .
```

### Emergency Compromise Playbook

| Compromised Key | Immediate Containment (First 15 Min) | Mandatory Follow-Up |
| --- | --- | --- |
| `AUTH_SECRET` | Rotate immediately on both `frontend` and `backend`; run `UPDATE users SET session_version = session_version + 1; TRUNCATE sessions;`. | Audit `audit_logs` & `platform_audit_logs`. |
| `ENCRYPTION_KEYRING` | Promote `k_emerg` immediately; keep `k_old` decrypt-only solely for emergency backfill. | Re-encrypt all PII tables, remove `k_old`, assess DPDP Act 2023 breach notification. |
| `DATABASE_TENANT_HMAC_KEYRING` | Replace with single fresh `t_emerg` key and force-restart all `backend` replicas. | Inspect PostgreSQL logs for rejected tenant capabilities. |
| `PQC_X25519_*` / `PQC_MLKEM768_*` | Promote `pqc-kem-emerg` immediately for new S3 writes. | Full ciphertext re-encryption (fresh DEK, not metadata-only re-wrap) for all objects under leaked `kid`, then delete leaked key. |
| `PQC_ED25519_*` / `PQC_MLDSA65_*` | Switch to `pqc-sig-emerg` and publish leaked `kid` with `revokedAt` in `pqc-manifest`. | Re-sign active TCs and recent audit checkpoints. |
