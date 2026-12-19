# syntax=docker/dockerfile:1
# api-gateway: Express 5, build bang `tsc -p tsconfig.json` (script "build"),
# start production `node dist/main.js` (script "start"). Port env GATEWAY_PORT (mac dinh 8080).
# Khong set NODE_ENV trong image: gateway bat buoc HTTPS cho JWT_JWKS_URL khi
# NODE_ENV=production (src/main.ts), nen compose dev de NODE_ENV=development.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run build

FROM node:22-alpine AS runtime
ENV GATEWAY_PORT=8080
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev
COPY --from=build /app/dist ./dist
USER node
EXPOSE 8080
# GET /health co san trong src/main.ts.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.GATEWAY_PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
