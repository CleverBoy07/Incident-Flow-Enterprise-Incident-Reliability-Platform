FROM node:22-alpine AS base
WORKDIR /app

COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api-gateway/package.json apps/api-gateway/package.json

RUN corepack enable && corepack prepare pnpm@9.12.0 --activate
RUN pnpm install

COPY apps/api-gateway apps/api-gateway
WORKDIR /app/apps/api-gateway
RUN pnpm build

EXPOSE 8080
CMD ["pnpm", "start"]