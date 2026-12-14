# One Node process serves the built SPA and the /api BFF. No database, no volumes.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/package-lock.json server/
RUN npm ci --ignore-scripts && npm ci --ignore-scripts --prefix server
COPY . .
# SPA -> /app/dist, BFF -> /app/server/dist
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3600
COPY server/package.json server/package-lock.json server/
RUN npm ci --omit=dev --ignore-scripts --prefix server
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/dist dist
# Mount verifier.config.json / trusted-issuers.json and point VERIFIER_CONFIG_FILE /
# TRUSTED_ISSUERS_FILE at them (paths are relative to /app, or absolute).
USER node
EXPOSE 3600
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3600/api/health || exit 1
CMD ["node", "server/dist/index.js"]
