FROM node:22-alpine
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/file-service/package.json apps/file-service/package.json

RUN corepack enable && corepack prepare pnpm@9.12.0 --activate
RUN apk add --no-cache openssl
RUN pnpm install --frozen-lockfile

COPY packages/shared packages/shared
COPY apps/file-service apps/file-service

RUN pnpm --filter @incident/shared build

WORKDIR /app/apps/file-service
RUN pnpm prisma:generate
RUN pnpm build

EXPOSE 4006
CMD ["pnpm", "start"]
