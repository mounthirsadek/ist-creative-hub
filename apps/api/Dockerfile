# syntax=docker/dockerfile:1.7
# IST Creative Hub — API / worker image. Build context: repository root.
#   docker build -f apps/api/Dockerfile -t ich-api .
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable && apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /repo

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --filter @ich/api...
COPY apps/api apps/api
RUN pnpm --filter @ich/api build
# Self-contained production bundle (production dependencies only) in /out.
RUN pnpm --filter @ich/api deploy --prod --legacy /out \
 && cp -r apps/api/dist /out/dist \
 && cd /out && node_modules/.bin/prisma generate

FROM base AS runtime
ENV NODE_ENV=production PORT=4000
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends tini curl && rm -rf /var/lib/apt/lists/* \
 && groupadd --system --gid 10001 ich && useradd --system --uid 10001 --gid ich --home /app ich \
 && mkdir -p /app/storage && chown -R ich:ich /app
COPY --from=build --chown=ich:ich /out /app
COPY --chown=ich:ich apps/api/docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh
USER ich
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=5 CMD curl -fsS "http://127.0.0.1:${HEALTH_PORT:-4000}/${HEALTH_PATH:-health/ready}" || exit 1
ENTRYPOINT ["/usr/bin/tini", "--", "/app/docker-entrypoint.sh"]
CMD ["api"]
