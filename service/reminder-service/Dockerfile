# syntax=docker/dockerfile:1
# reminder-service: NestJS, build bang `nest build` (script "build"). Khong co
# script start:prod (script "start" la `nest start` cho dev) nen start
# production la `node dist/main.js` (dist/main.js da kiem chung bang build local).
# Port env PORT: code mac dinh 8086, khop gateway route-target mac dinh
# (REMINDER_SERVICE_URL) nen image pin PORT=8086 cho EXPOSE/healthcheck.
# reminder_notification.sql o root: migration baseline
# (dist/database/migrations/*) doc tu process.cwd() khi chay migration nen
# mang theo o runtime.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run build

FROM node:22-alpine AS runtime
ENV PORT=8086
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY --from=build /app/reminder_notification.sql ./reminder_notification.sql
USER node
EXPOSE 8086
# Service khong co endpoint /health nen healthcheck kiem tra TCP o cong PORT.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "const net=require('net');const s=net.connect(Number(process.env.PORT||8086),'127.0.0.1');s.once('connect',()=>{s.end();process.exit(0)});s.once('error',()=>process.exit(1));setTimeout(()=>process.exit(1),3000)"
CMD ["node", "dist/main.js"]
