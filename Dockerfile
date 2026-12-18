# Backend image. Build from the repository root; DATABASE_URL must point to PostgreSQL.
FROM node:22-alpine

RUN apk add --no-cache openssl
WORKDIR /app

COPY backend/package*.json ./
COPY backend/prisma ./prisma
RUN npm ci --no-audit --no-fund

COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npx prisma generate && npm run build

ENV NODE_ENV=production
EXPOSE 4000
CMD ["sh", "-c", "npm run db:migrate:deploy && npm run seed:google-config:docker && exec node dist/server.js"]
