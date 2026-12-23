FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/web/package.json ./apps/web/package.json
COPY apps/ws-server/package.json ./apps/ws-server/package.json
COPY redis/package.json ./redis/package.json
COPY shared/package.json ./shared/package.json

RUN npm ci

COPY shared ./shared
COPY redis ./redis
COPY apps/ws-server ./apps/ws-server

RUN npm run build:shared && npm run build:redis && npm run build:ws


FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY apps/web/package.json ./apps/web/package.json
COPY apps/ws-server/package.json ./apps/ws-server/package.json
COPY redis/package.json ./redis/package.json
COPY shared/package.json ./shared/package.json

RUN npm ci --omit=dev --workspace=@doodly/ws-server --workspace=@doodly/redis --workspace=@doodly/shared

COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/redis/dist ./redis/dist
COPY --from=builder /app/apps/ws-server/dist ./apps/ws-server/dist

USER node

EXPOSE 3003

CMD ["node", "apps/ws-server/dist/index.js"]
