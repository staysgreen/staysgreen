# API image (monorepo-aware). Runs the TypeScript sources with tsx.
#
# The API applies Drizzle migrations on startup, so this container is the
# source of truth for schema upgrades. See docker-compose.prod.yml.
FROM node:25-alpine

RUN corepack enable && corepack prepare pnpm@12.23.0 --activate

WORKDIR /repo

# Install workspace deps for the API and its workspace dependencies only.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/db/package.json packages/db/
COPY packages/mailer/package.json packages/mailer/
COPY packages/notifications/package.json packages/notifications/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @staysgreen/api...

COPY packages/db packages/db
COPY packages/mailer packages/mailer
COPY packages/notifications packages/notifications
COPY apps/api apps/api

ENV NODE_ENV=production
EXPOSE 3000

WORKDIR /repo/apps/api
CMD ["pnpm", "start"]
