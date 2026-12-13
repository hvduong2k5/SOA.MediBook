# syntax=docker/dockerfile:1
# provider-service: NestJS ESM, build bang `tsc -p tsconfig.json` (script
# "build"), start production `node --enable-source-maps dist/main.js`
# (script "start"). engines yeu cau node >=22.12.0 nen dung node:22-alpine.
# Port/host: env PROVIDER_PORT (mac dinh 8083), PROVIDER_HOST (mac dinh trong
# code la 127.0.0.1 - khong dung duoc tu container khac ghi nen image dat
# PROVIDER_HOST=0.0.0.0).
# LUU Y runtime (xem readme.md muc "Khoi chay"): src/contract.ts doc OpenAPI
# tu ../../../api-contract/api-contract.yaml tinh tu dist/contract.js, tuc la
# /api-contract/api-contract.yaml trong container (hoac dat
# PROVIDER_CONTRACT_PATH). File nay nam ngoai build context cua service nen
# KHONG copy vao image duoc: compose.app.yaml mount ./api-contract vao
# /api-contract:ro. Migration (node dist/database/migrate.js) doc
# provider_resource.sql + migrations/ o root ung dung nen mang theo o runtime.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run build

FROM node:22-alpine AS runtime
ENV PROVIDER_PORT=8083 \
    PROVIDER_HOST=0.0.0.0
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY --from=build /app/provider_resource.sql ./provider_resource.sql
COPY --from=build /app/migrations ./migrations
COPY --from=build /app/rollback ./rollback
USER node
EXPOSE 8083
# GET /health (liveness) co san o src/health/health.controller.ts; khong dung
# /health/ready vi no phu thuoc DB/schema da migrate.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PROVIDER_PORT||8083)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/main.js"]
