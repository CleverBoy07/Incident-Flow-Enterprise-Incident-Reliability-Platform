FROM node:22-alpine
WORKDIR /app

COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY apps/audit-service/package.json apps/audit-service/package.json

RUN corepack enable && corepack prepare pnpm@9.12.0 --activate
RUN pnpm install

COPY packages/contracts packages/contracts
COPY packages/shared packages/shared
COPY apps/audit-service apps/audit-service

RUN pnpm --filter @incident/contracts build
RUN pnpm --filter @incident/shared build

WORKDIR /app/apps/audit-service
RUN pnpm prisma:generate
RUN pnpm build

EXPOSE 4005
CMD ["sh", "-c", "pnpm prisma:deploy && pnpm start"]