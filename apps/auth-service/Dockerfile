FROM node:22-alpine AS base
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/auth-service/package.json apps/auth-service/package.json

RUN corepack enable && corepack prepare pnpm@9.12.0 --activate
RUN apk add --no-cache openssl
RUN pnpm install --frozen-lockfile

COPY apps/auth-service apps/auth-service
COPY packages/shared packages/shared
WORKDIR /app/apps/auth-service
RUN pnpm --filter @incident/shared build
RUN pnpm prisma:generate
RUN pnpm build

EXPOSE 4001
CMD ["pnpm", "start"]
