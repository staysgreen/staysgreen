# API image (monorepo-aware). Runs the TypeScript sources with tsx.
#
# The API applies Drizzle migrations on startup, so this container is the
# source of truth for schema upgrades. See docker-compose.prod.yml.
FROM node:26-alpine

RUN npm install --global pnpm@12.26.0

WORKDIR /repo

# Install workspace deps for the API and its workspace dependencies only.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/db/package.json packages/db/
COPY packages/mailer/package.json packages/mailer/
COPY packages/notifications/package.json packages/notifications/
COPY packages/schedule/package.json packages/schedule/
COPY packages/status-page-themes/package.json packages/status-page-themes/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @staysgreen/api...

COPY packages/db packages/db
COPY packages/mailer packages/mailer
COPY packages/notifications packages/notifications
COPY packages/schedule packages/schedule
COPY packages/status-page-themes packages/status-page-themes
COPY apps/api apps/api
COPY docs/openapi.json docs/openapi.json

ENV NODE_ENV=production
EXPOSE 3000

WORKDIR /repo/apps/api
CMD ["pnpm", "start"]
