# syntax=docker/dockerfile:1

FROM node:22-slim AS deps
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/drivers/search/package.json packages/drivers/search/package.json
COPY packages/drivers/browser/package.json packages/drivers/browser/package.json
COPY packages/drivers/messaging/package.json packages/drivers/messaging/package.json
COPY packages/drivers/mcp/package.json packages/drivers/mcp/package.json
COPY apps/web/package.json apps/web/package.json

RUN npm ci --no-audit --no-fund

FROM deps AS builder
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps

RUN npm run build
RUN rm -rf apps/web/src apps/web/.next/cache

FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    DATABASE_PATH=/app/data/zzz.db \
    NEXT_TELEMETRY_DISABLED=1

RUN groupadd --system --gid 1001 zzz \
    && useradd --system --uid 1001 --gid zzz --create-home zzz \
    && mkdir -p /app/data \
    && chown -R zzz:zzz /app

COPY --from=builder --chown=zzz:zzz /app/package.json /app/package-lock.json ./
COPY --from=builder --chown=zzz:zzz /app/node_modules ./node_modules

COPY --from=builder --chown=zzz:zzz /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder --chown=zzz:zzz /app/packages/shared/dist ./packages/shared/dist

COPY --from=builder --chown=zzz:zzz /app/packages/db/package.json ./packages/db/package.json
COPY --from=builder --chown=zzz:zzz /app/packages/db/dist ./packages/db/dist

COPY --from=builder --chown=zzz:zzz /app/packages/core/package.json ./packages/core/package.json
COPY --from=builder --chown=zzz:zzz /app/packages/core/dist ./packages/core/dist

COPY --from=builder --chown=zzz:zzz /app/packages/drivers/search/package.json ./packages/drivers/search/package.json
COPY --from=builder --chown=zzz:zzz /app/packages/drivers/search/dist ./packages/drivers/search/dist

COPY --from=builder --chown=zzz:zzz /app/packages/drivers/browser/package.json ./packages/drivers/browser/package.json
COPY --from=builder --chown=zzz:zzz /app/packages/drivers/browser/dist ./packages/drivers/browser/dist

COPY --from=builder --chown=zzz:zzz /app/packages/drivers/messaging/package.json ./packages/drivers/messaging/package.json
COPY --from=builder --chown=zzz:zzz /app/packages/drivers/messaging/dist ./packages/drivers/messaging/dist

COPY --from=builder --chown=zzz:zzz /app/packages/drivers/mcp/package.json ./packages/drivers/mcp/package.json
COPY --from=builder --chown=zzz:zzz /app/packages/drivers/mcp/dist ./packages/drivers/mcp/dist

COPY --from=builder --chown=zzz:zzz /app/apps/web ./apps/web

USER zzz

EXPOSE 3000
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "exec", "--workspace=@zzz/web", "--no", "--", "next", "start", "-H", "0.0.0.0", "-p", "3000"]
