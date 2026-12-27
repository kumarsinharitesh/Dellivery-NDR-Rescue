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
RUN npm --workspace=backend run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/
COPY prisma ./prisma
RUN npm ci --workspace=backend --omit=dev && npx prisma generate --schema=prisma/schema.prisma

COPY --from=builder /app/backend/dist ./backend/dist

RUN chown -R node:node /app
USER node

EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "backend/dist/index.js"]
