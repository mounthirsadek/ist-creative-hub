# syntax=docker/dockerfile:1.7
# IST Creative Hub — web image (Next.js standalone). Build context: repository root.
#   docker build -f apps/web/Dockerfile -t ich-web .
# No secrets are needed at build time. API_INTERNAL_URL is a BUILD argument: Next.js bakes rewrite destinations into the
# build, so changing it requires a rebuild (default http://api:4000, the compose service name). CSP_ASSET_ORIGINS is read at runtime.
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

# ── Dependencies (workspace-aware, single root lockfile) ──
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --filter @ich/web...

# ── Build ──
FROM deps AS build
COPY apps/web apps/web
COPY apps/extension apps/extension
ARG API_INTERNAL_URL=http://api:4000
# Public address the packaged Chrome extension talks to. Empty = the default in apps/extension/pack.mjs.
ARG EXTENSION_SERVER_URL=
ENV API_INTERNAL_URL=$API_INTERNAL_URL EXTENSION_SERVER_URL=$EXTENSION_SERVER_URL
RUN pnpm --filter @ich/web build

# ── Runtime: only the traced standalone server, static assets and public files ──
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
RUN groupadd --system --gid 10001 ich && useradd --system --uid 10001 --gid ich --home /app ich \
 && mkdir -p /app/apps/web/.next/cache && chown -R ich:ich /app
COPY --from=build --chown=ich:ich /repo/apps/web/.next/standalone ./
COPY --from=build --chown=ich:ich /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=ich:ich /repo/apps/web/public ./apps/web/public
USER ich
EXPOSE 3000
# Uses Node itself so the image needs no curl/wget.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "apps/web/server.js"]
