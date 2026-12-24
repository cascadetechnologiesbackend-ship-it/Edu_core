# Dockerfile for educore-backend (@schoolmitra/backend)
# Standalone Fastify HTTP/tRPC API (dist/server.js) + BullMQ Worker (dist/worker.js)
#
# When building from a detached educore-backend repo:
#   - Ensure @schoolmitra/database and @schoolmitra/validators are resolvable via
#     .npmrc (GitHub Packages / private npm) or ./vendor/*.tgz before `pnpm install`.

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@9.7.0 --activate
WORKDIR /app

FROM base AS deps
COPY package.json ./
COPY .npmrc* ./
COPY vendor* ./vendor/
RUN pnpm install --no-frozen-lockfile

FROM deps AS builder
COPY . .
RUN pnpm run build

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV START_HTTP_SERVER=true
ENV PORT=4000
ENV HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 backenduser

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder --chown=backenduser:nodejs /app/dist ./dist

USER backenduser

EXPOSE 4000

# Default entrypoint runs the Fastify HTTP/tRPC server.
# Override CMD to ["node", "dist/worker.js"] for BullMQ background worker containers.
CMD ["node", "dist/server.js"]
