# Pin to an immutable @sha256:<digest> from `docker buildx imagetools inspect node:24.21.0-slim` in CI/CD.
FROM node:24.21.0-slim AS builder
WORKDIR /app

COPY client/package.json client/package-lock.json ./client/
COPY server/package.json server/package-lock.json ./server/
RUN npm ci --prefix client && npm ci --prefix server

COPY shared ./shared
COPY client ./client
COPY server ./server
RUN npm run build --prefix client && npm run build --prefix server

FROM node:24.21.0-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3001 \
    NEXTMOVE_DB_PATH=/data/nextmove.db

COPY server/package.json server/package-lock.json ./server/
RUN npm ci --omit=dev --ignore-scripts --prefix server && npm cache clean --force

COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/client/dist ./client/dist
RUN mkdir -p /data && chown node:node /data

EXPOSE 3001
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/health', { signal: AbortSignal.timeout(4000) }).then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

USER node
CMD ["node", "server/dist/index.js"]
