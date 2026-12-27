FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/
COPY worker/package.json ./worker/
COPY frontend/package.json ./frontend/
COPY prisma ./prisma

RUN npm ci
RUN npx prisma generate --schema=prisma/schema.prisma

COPY tsconfig.base.json ./
COPY backend ./backend
COPY worker ./worker
RUN npm --workspace=backend run build && npm --workspace=worker run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/
COPY worker/package.json ./worker/
COPY prisma ./prisma
RUN npm ci --workspace=backend --workspace=worker --omit=dev && npx prisma generate --schema=prisma/schema.prisma

COPY --from=builder /app/backend/dist ./backend/dist
COPY --from=builder /app/worker/dist ./worker/dist

RUN chown -R node:node /app
USER node

CMD ["node", "worker/dist/index.js"]
