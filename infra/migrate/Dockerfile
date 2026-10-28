# One-shot migration job. Runs reviewed Prisma migrations serially, once, before
# application replicas start. It never runs `db push` or `migrate resolve`.
FROM node:22-alpine
RUN apk add --no-cache openssl && npm install -g prisma@5.22.0 && npm cache clean --force
WORKDIR /migrations
COPY apps/auth-service/prisma auth/prisma
COPY apps/incident-service/prisma incident/prisma
COPY apps/notification-service/prisma notification/prisma
COPY apps/analytics-service/prisma analytics/prisma
COPY apps/audit-service/prisma audit/prisma
COPY apps/file-service/prisma file/prisma
COPY apps/ai-service/prisma ai/prisma
COPY apps/billing-service/prisma billing/prisma
COPY infra/migrate/migrate.sh /usr/local/bin/migrate.sh
RUN chmod +x /usr/local/bin/migrate.sh
USER node
CMD ["migrate.sh"]
