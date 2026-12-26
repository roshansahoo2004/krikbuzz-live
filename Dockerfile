FROM node:24-bookworm-slim AS base
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/

FROM base AS build
RUN npm ci --ignore-scripts --no-audit
COPY tsconfig.json .
COPY backend/ backend/
COPY frontend/ frontend/
RUN npm run db:generate && npm run build

FROM build AS migrate
COPY deploy/grants.sql /app/backend/grants.sql
USER node
CMD ["npm", "run", "db:deploy"]

FROM caddy:2-alpine AS edge
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/frontend/dist /srv

FROM base AS dependencies
RUN npm ci --workspace=backend --omit=dev --ignore-scripts --no-audit

FROM base AS api
ENV NODE_ENV=production PORT=4000
COPY --from=dependencies /app/node_modules /app/node_modules
COPY --from=build /app/backend/dist backend/dist
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/ready',{signal:AbortSignal.timeout(3500)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "backend/dist/server.js"]
