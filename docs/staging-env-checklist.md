# Staging Environment Checklist & Two-Pass PQC Cutover

**Baseline Tag:** `prod-ready-v8`  
**Zero Secrets Notice:** This checklist lists variable **names** only. Never commit real credentials or keys into Git.

---

## 1. Tier-by-Tier Required Environment Contract

### Edge / Ingress (Cloudflare WAF, AWS ALB, or Nginx)
- Unconditionally strip incoming `x-middleware-subrequest` header before traffic reaches `educore-frontend`.
- Enforce HTTPS/TLS 1.3 and terminate TLS before forwarding with exact proxy hop depth matching `TRUST_PROXY_HOPS`.

### Data Tier (`educore-data`)
| Variable | Purpose | Rule |
| --- | --- | --- |
| `MIGRATION_DATABASE_URL` | Schema owner connection for Drizzle migrations (`0098`, `0099`) | Migration job ONLY — never attach to runtime API/worker/frontend pods |

### Backend API + Worker (`educore-backend`)
| Variable | Purpose | Fail-Closed Rule (`NODE_ENV=production`) |
| --- | --- | --- |
| `NODE_ENV` | Runtime mode | Must be `production` |
| `DATABASE_URL` | Runtime PostgreSQL URL (`schoolmitra_app`) | Role MUST have `NOSUPERUSER`, `NOBYPASSRLS` |
| `REDIS_URL` (or `VALKEY_URL`) | Redis/Valkey with TLS (`rediss://`) + AUTH | Required; boots fail closed & OTP/rate-limit fail closed if absent |
| `AUTH_SECRET` | `HS512` session JWT signing secret | `>= 64` random bytes; **identical** to `educore-frontend` |
| `ENCRYPTION_KEY` (or `ENCRYPTION_KEYRING`) | AES-256-GCM PII encryption | 64 hex chars; never `DEMO_ENCRYPTION_KEY` |
| `IMPERSONATION_SECRET` | Super-admin tenant impersonation HMAC | Distinct 32+ byte secret (`!process.env.CI` bypass removed) |
| `DATABASE_TENANT_HMAC_KEY` | Blind search HMAC derivation | 32+ byte secret (defaults to `ENCRYPTION_KEY` if unset) |
| `TC_VERIFICATION_HMAC_SECRET` | Public TC QR verification HMAC | 32+ byte secret (defaults to `ENCRYPTION_KEY` if unset) |
| `CRON_SECRET` | Internal scheduled job bearer auth | Required for cron endpoints (`401` if missing) |
| `GPS_DEVICE_API_KEY` | Bus GPS webhook auth | Required for `/api/webhooks/gps-ping` |
| `NEXT_PUBLIC_APP_URL` / `APP_URL` | Canonical outbound link origin | No `localhost:3002` allowed; throws in prod if missing |
| `CORS_ORIGIN` | Allowed browser origins | Comma-separated HTTPS origins; no wildcard or localhost |
| `TRUST_PROXY_HOPS` | Exact reverse-proxy hop depth | `1` behind single ALB/Render edge; `2` behind Cloudflare + ALB |
| `S3_BUCKET`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Object storage (optional `AWS_S3_ENDPOINT`) | Required; local filesystem fallback disabled in prod |
| `SMS_PROVIDER` + provider keys | Twilio (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`) or MSG91/Fast2SMS/DLT (`SMS_API_KEY`, `SMS_SENDER_ID`, `SMS_DLT_PE_ID`, `SMS_DLT_TEMPLATE_ID`) | Demo short-circuits disabled in prod |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | Transactional email SMTP | Demo short-circuits disabled in prod |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Payments & webhook HMAC | Never point API/checkout URLs to localhost |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web Push (RFC 8030/8291/8292) | Mock push blocked in prod |
| `PQC_OBJECT_ENCRYPTION_ENABLED` | Hybrid `X25519 + ML-KEM-768` S3 envelope | **`false`** in Pass 1 → **`true`** in Pass 2 |
| `PQC_SIGNING_PRIVATE_KEY`, `PQC_SIGNING_PUBLIC_KEY` | Hybrid `Ed25519 + ML-DSA-65` manifest/TC proofs | Mounted from Secrets Manager |

### Frontend (`educore-frontend`)
| Variable | Purpose | Strict Rule |
| --- | --- | --- |
| `NODE_ENV` | Runtime mode | Must be `production` |
| `AUTH_SECRET` | Edge middleware `HS512` JWT verification | **Identical** to `educore-backend` |
| `BACKEND_INTERNAL_URL` | Server-to-server Fastify base URL | Throws lazily if missing in prod (never falls back to `127.0.0.1:4000`) |
| `NEXT_PUBLIC_API_URL` | Public browser API base URL | HTTPS origin |
| `NEXT_PUBLIC_APP_URL` | Public app canonical origin | HTTPS origin |

> **Isolation Rule:** Never place `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `REDIS_URL`, `S3_*`, `ENCRYPTION_KEY`, or `PQC_*_PRIVATE_KEY` in `educore-frontend`.

---

## 2. Two-Pass Cutover Sequence

### Pass 0 — Data Layer
1. Apply migrations `0098` & `0099` using `MIGRATION_DATABASE_URL`.
2. Confirm `schoolmitra_app` has `rolsuper = false` and `rolbypassrls = false`.
3. If staging contains pre-existing users with `mobile_search_hash IS NULL`, run `backfillUserMobileSearchHashes()` once per tenant inside `withTenant(schoolId)`.

### Pass 1 — Core Runtime (`PQC_OBJECT_ENCRYPTION_ENABLED=false`)
1. Boot `educore-backend` (API + Worker) and `educore-frontend`.
2. Run:
   ```bash
   node scripts/staging-smoke-test.mjs \
     --frontend-url https://staging.example.edu \
     --backend-url https://api-staging.example.edu \
     --pass=1
   ```
3. Restart `educore-backend` once during an active OTP test and confirm Redis-backed OTPs and rate limits survive restart.

### Pass 2 — Live PQC Object Cipher (`PQC_OBJECT_ENCRYPTION_ENABLED=true`)
1. Set `PQC_OBJECT_ENCRYPTION_ENABLED=true` on `educore-backend` and restart.
2. Run:
   ```bash
   STAGING_TEST_EMAIL="..." \
   STAGING_TEST_PASSWORD="..." \
   STAGING_TEST_STUDENT_ID="..." \
   node scripts/staging-smoke-test.mjs \
     --frontend-url https://staging.example.edu \
     --backend-url https://api-staging.example.edu \
     --pass=2
   ```
3. Upload one staff avatar (loads via presigned S3 URL) and one staff PDF (streams decrypted via `/api/files?key=...` with `Cache-Control: no-store, private`).
