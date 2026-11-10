# syntax=docker/dockerfile:1.7
# Targets:
#   runtime (default)  API or worker image. Never runs migrations on start.
#   migrate            One-shot image that runs `prisma migrate deploy` and exits.
# Build: docker build --build-arg GIT_SHA=$(git rev-parse --short HEAD) -t whatsapp-communication-engine-backend .
# Migrate: docker build --target migrate -t whatsapp-communication-engine-migrate . && docker run --env-file .env whatsapp-communication-engine-migrate
FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY prisma ./prisma
RUN pnpm install --frozen-lockfile

# Keeps the Prisma CLI (a dev dependency) so migrations run from a dedicated image instead of
# racing between API replicas at startup.
FROM deps AS migrate
ENV NODE_ENV=production
RUN addgroup -S -g 10001 app && adduser -S -u 10001 -G app app
USER 10001:10001
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]

FROM deps AS build
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN pnpm prisma generate && pnpm build && pnpm prune --prod

FROM node:22-alpine AS runtime
ARG GIT_SHA=unknown
ENV NODE_ENV=production \
    GIT_SHA=${GIT_SHA} \
    PORT=3000 \
    HEALTHCHECK_PORT=3000
LABEL org.opencontainers.image.revision=${GIT_SHA}
WORKDIR /app
RUN addgroup -S -g 10001 app && adduser -S -u 10001 -G app app
COPY --from=build --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/dist ./dist
COPY --from=build --chown=app:app /app/prisma ./prisma
COPY --from=build --chown=app:app /app/package.json ./package.json
USER 10001:10001
EXPOSE 3000 9464
# Busybox wget ships with alpine. The worker sets HEALTHCHECK_PORT=9464, where its metrics
# server also answers /health/live.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${HEALTHCHECK_PORT}/health/live" || exit 1
# Override CMD with ["node", "dist/worker.main.js"] for the worker deployment.
CMD ["node", "dist/main.js"]
