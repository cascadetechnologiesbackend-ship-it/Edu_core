# Staging Ingress (Nginx + Cloudflare), S3 IAM & PM2 Deployment Kit

## 1. Cloudflare Edge Transform Rule (If Fronted by Cloudflare)
1. Dashboard → **Rules** → **Transform Rules** → **Modify Request Header** → **Create rule**.
2. Match: **All incoming requests** (or hostname equals `staging.example.edu`).
3. Action: **Remove** header **`x-middleware-subrequest`** (unconditionally strips spoofed Next.js bypass headers).
4. SSL/TLS mode: **Full (strict)**.

### Matching `TRUST_PROXY_HOPS`
| Topology | `TRUST_PROXY_HOPS` |
| --- | :---: |
| Nginx → Fastify (single EC2, no CDN) | `1` |
| Cloudflare → Nginx → Fastify | `2` |

---

## 2. Nginx Reverse Proxy (`/etc/nginx/sites-available/schoolmitra-staging`)

```nginx
map $http_upgrade $connection_upgrade {
  default upgrade;
  '' close;
}

# Frontend (Next.js)
server {
  listen 443 ssl http2;
  server_name staging.example.edu;

  client_max_body_size 25m;

  ssl_certificate     /etc/letsencrypt/live/staging.example.edu/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/staging.example.edu/privkey.pem;

  location / {
    proxy_pass http://127.0.0.1:3002;
    proxy_http_version 1.1;

    # CRITICAL: unconditionally strip Next.js middleware bypass header
    proxy_set_header x-middleware-subrequest "";

    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;

    # Support streaming responses & SSR without buffering stalls
    proxy_buffering off;
    proxy_read_timeout 120s;
  }
}

# Backend API (Fastify)
server {
  listen 443 ssl http2;
  server_name api-staging.example.edu;

  client_max_body_size 25m;

  ssl_certificate     /etc/letsencrypt/live/api-staging.example.edu/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/api-staging.example.edu/privkey.pem;

  location / {
    proxy_pass http://127.0.0.1:4000;
    proxy_http_version 1.1;

    proxy_set_header x-middleware-subrequest "";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;

    # Disable buffering for SSE / streamed PDF & PQC file downloads
    proxy_buffering off;
    proxy_read_timeout 120s;
  }
}
```

Test & reload:
```bash
sudo nginx -t && sudo systemctl reload nginx
```

---

## 3. Redis / ElastiCache Valkey Compatibility (`redisConnection.ts`)
- **AWS ElastiCache for Valkey / Redis (TLS + AUTH):**
  `VALKEY_URL=rediss://default:<token>@<cluster-endpoint>:6379` (note: `valkeys://` is automatically normalized to `rediss://` inside `getRedisUrl()`).
- **Local EC2 Redis (bind to loopback + password):**
  `REDIS_URL=redis://:<strong-password>@127.0.0.1:6379` (`requirepass` mandatory).
- **Note:** `NODE_ENV=production` **throws** at runtime if `REDIS_URL`/`VALKEY_URL` (or host+port) is missing.

---

## 4. Minimum S3 Bucket IAM Policy (`storage.ts`)
Attach to the EC2 instance profile or dedicated IAM user for `educore-backend` (never grant S3 credentials to `educore-frontend`):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "s3:PutObject",
        "s3:GetObject",
        "s3:DeleteObject",
        "s3:AbortMultipartUpload",
        "s3:ListMultipartUploadParts"
      ],
      "Resource": "arn:aws:s3:::YOUR-STAGING-BUCKET/*"
    },
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket", "s3:ListBucketMultipartUploads"],
      "Resource": "arn:aws:s3:::YOUR-STAGING-BUCKET"
    }
  ]
}
```

---

## 5. PM2 Process Config (`ecosystem.config.cjs`)
Store env files outside the repo at `/etc/schoolmitra/backend.env` and `/etc/schoolmitra/frontend.env` with `chmod 600`.

```javascript
module.exports = {
  apps: [
    {
      name: "educore-api",
      cwd: "/opt/schoolmitra/backend",
      script: "dist/server.js",
      node_args: "--env-file=/etc/schoolmitra/backend.env",
      instances: 1,
      exec_mode: "fork",
      max_memory_restart: "1024M",
      env: { NODE_ENV: "production", PORT: "4000" },
    },
    {
      name: "educore-worker",
      cwd: "/opt/schoolmitra/backend",
      script: "dist/worker.js",
      node_args: "--env-file=/etc/schoolmitra/backend.env",
      instances: 1,
      exec_mode: "fork",
      max_memory_restart: "768M",
      env: { NODE_ENV: "production" },
    },
    {
      name: "educore-web",
      cwd: "/opt/schoolmitra/frontend",
      script: "node_modules/next/dist/bin/next",
      args: "start -p 3002 -H 127.0.0.1",
      node_args: "--env-file=/etc/schoolmitra/frontend.env",
      instances: 1,
      exec_mode: "fork",
      max_memory_restart: "1024M",
      env: { NODE_ENV: "production", PORT: "3002" },
    },
  ],
};
```

> **Isolation check:** Verify `/etc/schoolmitra/frontend.env` contains **zero** `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `REDIS_URL`, `VALKEY_URL`, `S3_*`, `ENCRYPTION_KEY`, or `PQC_*_PRIVATE_KEY` variables using `node scripts/check-staging-env.mjs`.
