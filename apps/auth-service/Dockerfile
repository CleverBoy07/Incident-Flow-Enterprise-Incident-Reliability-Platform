FROM node:22-alpine AS base
WORKDIR /app

COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/auth-service/package.json apps/auth-service/package.json

RUN corepack enable && corepack prepare pnpm@9.12.0 --activate
RUN pnpm install

COPY apps/auth-service apps/auth-service
WORKDIR /app/apps/auth-service
RUN pnpm prisma:generate
RUN pnpm build

EXPOSE 4001
CMD ["sh", "-c", "pnpm prisma:deploy && pnpm start"]