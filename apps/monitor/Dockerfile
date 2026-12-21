# Worker image (monorepo-aware). Runs the TypeScript sources with tsx.
#
# The worker uses a PostgreSQL-backed scheduler and does not need Redis.
# busybox ping (included in Alpine) is used for ICMP checks.
FROM node:26-alpine

RUN npm install --global pnpm@12.26.0

WORKDIR /repo

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/db/package.json packages/db/
COPY packages/mailer/package.json packages/mailer/
COPY packages/notifications/package.json packages/notifications/
COPY packages/schedule/package.json packages/schedule/
COPY apps/monitor/package.json apps/monitor/
RUN pnpm install --frozen-lockfile --filter @staysgreen/monitor...

COPY packages/db packages/db
COPY packages/mailer packages/mailer
COPY packages/notifications packages/notifications
COPY packages/schedule packages/schedule
COPY apps/monitor apps/monitor

ENV NODE_ENV=production
WORKDIR /repo/apps/monitor
CMD ["pnpm", "start"]
