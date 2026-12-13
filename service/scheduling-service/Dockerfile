# syntax=docker/dockerfile:1
# scheduling-service: NestJS, build bang `nest build` (script "build"),
# start production `node dist/main` (script "start:prod"). Port: env PORT
# override config.json "port" (8084).
# LUU Y runtime: src/config.ts doc config.json o SERVICE_ROOT = <root>/ (thu
# muc cha cua dist/) nen image phai mang config.json o /app/config.json;
# secret van lay tu bien moi truong, khong bake .env vao image.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run build

FROM node:22-alpine AS runtime
ENV PORT=8084
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY --from=build /app/config.json ./config.json
USER node
EXPOSE 8084
# Service khong co endpoint /health nen healthcheck kiem tra TCP o cong PORT.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "const net=require('net');const s=net.connect(Number(process.env.PORT||8084),'127.0.0.1');s.once('connect',()=>{s.end();process.exit(0)});s.once('error',()=>process.exit(1));setTimeout(()=>process.exit(1),3000)"
CMD ["node", "dist/main"]
