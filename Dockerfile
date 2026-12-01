# Dockerfile for SchoolMitra ERP
# Production Multi-Stage Build with Next.js Standalone Mode

# ── Base Stage ───────────────────────────────────────────────────────────────
FROM node:20-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@9.7.0 --activate

WORKDIR /app

# ── Dependencies Stage ───────────────────────────────────────────────────────
FROM base AS deps
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs ./
COPY backend/package.json ./backend/
COPY database/package.json ./database/
COPY frontend/package.json ./frontend/
COPY packages/domain-events/package.json ./packages/domain-events/
COPY packages/dpdp/package.json ./packages/dpdp/
COPY packages/entity-engine/package.json ./packages/entity-engine/
COPY packages/validators/package.json ./packages/validators/
COPY packages/eslint-plugin-schoolmitra/package.json ./packages/eslint-plugin-schoolmitra/

RUN pnpm install --frozen-lockfile

# ── Build Stage ──────────────────────────────────────────────────────────────
FROM base AS builder
WORKDIR /app

COPY . .

COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/backend/node_modules ./backend/node_modules
COPY --from=deps /app/database/node_modules ./database/node_modules
COPY --from=deps /app/frontend/node_modules ./frontend/node_modules
COPY --from=deps /app/packages/domain-events/node_modules ./packages/domain-events/node_modules
COPY --from=deps /app/packages/dpdp/node_modules ./packages/dpdp/node_modules
COPY --from=deps /app/packages/entity-engine/node_modules ./packages/entity-engine/node_modules
COPY --from=deps /app/packages/validators/node_modules ./packages/validators/node_modules

ENV NODE_ENV=production
ENV NEXT_OUTPUT_STANDALONE=true
ENV NEXT_TELEMETRY_DISABLED=1
ENV AUTH_SECRET="build-time-dummy-secret-at-least-32-chars-long"
ENV NEXTAUTH_SECRET="build-time-dummy-secret-at-least-32-chars-long"
ENV ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcde0"
ENV REDIS_URL="redis://127.0.0.1:6379"

RUN pnpm --filter @schoolmitra/database run type-check
RUN pnpm --filter @schoolmitra/validators run type-check
RUN pnpm --filter @schoolmitra/frontend build

# ── Production Runner ────────────────────────────────────────────────────────
FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

COPY --from=builder /app/frontend/public ./public
COPY --from=builder /app/frontend/public ./frontend/public
COPY --from=builder --chown=nextjs:nodejs /app/frontend/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/frontend/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/frontend/.next/static ./frontend/.next/static

USER nextjs

EXPOSE 3000

CMD ["node", "frontend/server.js"]
