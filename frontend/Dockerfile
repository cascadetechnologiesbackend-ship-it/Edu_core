# Dockerfile for educore-frontend (@schoolmitra/frontend)
# Standalone Next.js 14 PWA UI Shell (zero DB / zero backend code)
#
# When building from a detached educore-frontend repo:
#   - Ensure @schoolmitra/validators and @schoolmitra/entity-engine are resolvable
#     via .npmrc (GitHub Packages / private npm) or ./vendor/*.tgz before `pnpm install`.

FROM node:20-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@9.7.0 --activate
WORKDIR /app

FROM base AS deps
COPY package.json ./
COPY .npmrc* ./
COPY vendor* ./vendor/
COPY tools ./tools
RUN pnpm install --no-frozen-lockfile

FROM deps AS builder
COPY . .
ENV NODE_ENV=production
ENV NEXT_OUTPUT_STANDALONE=true
ENV NEXT_TELEMETRY_DISABLED=1
# Dummy build-time secret only used if static optimization evaluates Edge helpers;
# supply the real matching AUTH_SECRET at container runtime.
ENV AUTH_SECRET="build-time-dummy-secret-at-least-32-chars-long"
RUN pnpm run build

FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3002
ENV HOSTNAME="0.0.0.0"

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs

EXPOSE 3002

CMD ["node", "server.js"]
