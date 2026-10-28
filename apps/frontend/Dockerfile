FROM node:22-alpine
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY apps/frontend/package.json apps/frontend/package.json

RUN corepack enable && corepack prepare pnpm@9.12.0 --activate
RUN pnpm install --frozen-lockfile

COPY apps/frontend apps/frontend
WORKDIR /app/apps/frontend

EXPOSE 3000
CMD ["pnpm", "dev"]