# syntax=docker/dockerfile:1
# identity-service: NestJS, build bang `nest build` (script "build"),
# start production `node dist/main.js` (script "start"; khong co start:prod rieng).
# Port env PORT (mac dinh 8081).

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run build

FROM node:22-alpine AS runtime
ENV PORT=8081
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev
COPY --from=build /app/dist ./dist
USER node
EXPOSE 8081
# Service khong co endpoint /health (chi co /.well-known/jwks.json can signing
# key dung truoc khi dung duoc) nen healthcheck kiem tra TCP o cong PORT.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "const net=require('net');const s=net.connect(Number(process.env.PORT||8081),'127.0.0.1');s.once('connect',()=>{s.end();process.exit(0)});s.once('error',()=>process.exit(1));setTimeout(()=>process.exit(1),3000)"
CMD ["node", "dist/main.js"]
