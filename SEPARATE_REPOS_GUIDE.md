# SchoolMitra ERP — Separate Repositories & Independent Hosting Guide

Following Phases 0–3 of the strangler decoupling migration, `database/`, `backend/`, and `frontend/` are runtime-, build-, and test-isolated with zero Turborepo dependencies.

---

## 1. Repository Architecture Overview

| Service / Repo | Package | Responsibilities | Build / Start |
| :--- | :--- | :--- | :--- |
| **`educore-data`** (`database/`) | `@schoolmitra/database` | Drizzle schema, SQL migrations, RLS policies, GCM crypto helpers, seeders | `pnpm run build` / `pnpm run db:migrate` |
| **`educore-backend`** (`backend/`) | `@schoolmitra/backend` | Fastify HTTP + tRPC API (`:4000`), auth/JWT/TOTP, RBAC, DPDP, Razorpay webhooks, PDFs, BullMQ workers | `pnpm run build` -> `node dist/server.js` & `node dist/worker.js` |
| **`educore-frontend`** (`frontend/`) | `@schoolmitra/frontend` | Stateless Next.js 14 App Router UI & Role PWAs (`:3002`), Edge JWT verification (`middleware.ts`), API proxy | `pnpm run build` -> `node server.js` (`standalone`) |
| **Shared Contracts** (`packages/`) | `@schoolmitra/validators`, `@schoolmitra/entity-engine` | Compiled (`dist/` + `.d.ts`) Zod schemas, route matrices, and Omnibox Query NER | `pnpm run build:packages` |

> Note: `@schoolmitra/dpdp` and `@schoolmitra/domain-events` were folded directly into `backend/src/lib/`, and `eslint-plugin-schoolmitra` is vendored inside `frontend/tools/eslint-plugin-schoolmitra/`.

---

## 2. Splitting into 3 Separate Git Repositories

Run from the root of the monorepo on your clean branch:

```bash
# 1. Extract history for each tier into its own branch
git subtree split --prefix=database -b split-educore-data
git subtree split --prefix=backend  -b split-educore-backend
git subtree split --prefix=frontend -b split-educore-frontend

# 2. Push each split branch into its new empty repository
git push git@github.com:<ORG>/educore-data.git     split-educore-data:main
git push git@github.com:<ORG>/educore-backend.git  split-educore-backend:main
git push git@github.com:<ORG>/educore-frontend.git split-educore-frontend:main
```

When extracting shared contract packages (`packages/validators`, `packages/entity-engine`) into separate repos or a lightweight contracts repo, use the same `git subtree split --prefix=packages/<name>` flow.

---

## 3. Consuming Shared Packages Without `workspace:*`

All `workspace:*` links have already been replaced with semver `"^11.67.2"` (and `"file:./tools/eslint-plugin-schoolmitra"` in `frontend/`). Choose either distribution workflow when installing in detached repos:

### Option A: Private npm / GitHub Packages (Recommended for CI/CD)
1. Publish compiled artifacts (`dist/` + `.d.ts`) from `@schoolmitra/validators`, `@schoolmitra/entity-engine`, and `@schoolmitra/database`:
   ```bash
   pnpm --filter @schoolmitra/validators build && pnpm --filter @schoolmitra/validators publish --access restricted
   pnpm --filter @schoolmitra/entity-engine build && pnpm --filter @schoolmitra/entity-engine publish --access restricted
   pnpm --filter @schoolmitra/database build && pnpm --filter @schoolmitra/database publish --access restricted
   ```
2. Copy `.npmrc.example` to `.npmrc` inside `educore-backend` and `educore-frontend`, configuring `@schoolmitra:registry` and `NODE_AUTH_TOKEN`.

### Option B: Local Compiled `.tgz` Tarballs (Zero Registry Needed)
1. Run `pnpm run pack:shared` from the root to build and pack `dist-packages/*.tgz`.
2. Copy the relevant tarballs into `./vendor/` of each detached repo and point `package.json` dependencies to `file:./vendor/<package>.tgz` before running `pnpm install` or `docker build`.

---

## 4. Environment & Security Parity Across Separated Hosts

1. **Shared `AUTH_SECRET` (Mandatory Parity):**
   - `educore-backend` (`backend/.env.example`) signs HS256 JWT session cookies (`schoolmitra_session`).
   - `educore-frontend` (`frontend/.env.example`) verifies `schoolmitra_session` in Next.js Edge middleware (`src/middleware.ts` -> `src/lib/authSessionEdge.ts`).
   - **`AUTH_SECRET` MUST be identical across `educore-backend` and `educore-frontend`.** Rotate them together.
2. **Database & Secret Isolation:**
   - `educore-frontend` needs **NO** `DATABASE_URL`, `ENCRYPTION_KEY`, `REDIS_URL`, `RAZORPAY_KEY_SECRET`, or S3 credentials.
   - Only `educore-data` needs `MIGRATION_DATABASE_URL` (table owner for DDL/RLS migrations); `educore-backend` runs exclusively under the non-owner, RLS-enforced `DATABASE_URL` app role.
3. **Separate-Host Cookie & CORS Setup:**
   - Recommended topology: proxy `/api/*` and `/trpc/*` through `educore-frontend` (using `BACKEND_INTERNAL_URL=https://api.yourdomain.com` with `NEXT_PUBLIC_API_URL=""`) **or** host API and Web under the same root domain (`app.schoolmitra.in` + `api.schoolmitra.in`) with `CORS_ORIGIN=https://app.schoolmitra.in` and `credentials: "include"`.
   - Ensure `NEXT_OUTPUT_STANDALONE=true` when building `frontend/Dockerfile` (`node server.js`).
