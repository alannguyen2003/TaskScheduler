# syntax=docker/dockerfile:1.7
# worker image (research R3). Build context: repository root.
FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN apk add --no-cache openssl && corepack enable && corepack prepare pnpm@11.17.0 --activate
WORKDIR /repo

FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm fetch
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --offline
RUN pnpm --filter "@sta/worker..." build
RUN pnpm --filter @sta/worker deploy --legacy --prod /out

FROM node:22-alpine AS runtime
RUN apk add --no-cache openssl
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out/package.json ./package.json
COPY --from=build --chown=node:node /out/dist ./dist
COPY --from=build --chown=node:node /out/node_modules ./node_modules
# The upload area's mount point, owned by node so a fresh named volume starts writable (004 T023).
RUN mkdir -p /data/uploads && chown node:node /data/uploads
USER node
# Liveness = a fresh heartbeat file (research R10); no HTTP port is opened.
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=3 CMD ["node", "dist/healthcheck.js"]
CMD ["node", "dist/main.js"]
