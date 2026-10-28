FROM node:22-alpine AS base
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY apps/incident-service/package.json apps/incident-service/package.json

RUN corepack enable && corepack prepare pnpm@9.12.0 --activate
RUN apk add --no-cache openssl
RUN pnpm install --frozen-lockfile

COPY packages/contracts packages/contracts
COPY packages/shared packages/shared
COPY apps/incident-service apps/incident-service

RUN pnpm --filter @incident/contracts build
RUN pnpm --filter @incident/shared build

WORKDIR /app/apps/incident-service
RUN pnpm prisma:generate
RUN pnpm build

EXPOSE 4002
CMD ["pnpm", "start"]
