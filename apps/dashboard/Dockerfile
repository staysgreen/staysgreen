# Production image for apps/dashboard (Next.js standalone output).
FROM node:26-alpine AS builder

RUN npm install --global pnpm@12.26.0

WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/dashboard/package.json apps/dashboard/
COPY packages/ui/package.json packages/ui/
COPY packages/schedule/package.json packages/schedule/
COPY packages/status-page-themes/package.json packages/status-page-themes/
RUN pnpm install --frozen-lockfile --filter @staysgreen/dashboard...

COPY apps/dashboard apps/dashboard
COPY packages/ui packages/ui
COPY packages/schedule packages/schedule
COPY packages/status-page-themes packages/status-page-themes
RUN pnpm --filter @staysgreen/dashboard build

FROM node:26-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
ENV HOSTNAME=0.0.0.0

COPY --from=builder /repo/apps/dashboard/.next/standalone ./
COPY --from=builder /repo/apps/dashboard/.next/static ./apps/dashboard/.next/static
COPY --from=builder /repo/apps/dashboard/public ./apps/dashboard/public

EXPOSE 3001
CMD ["node", "apps/dashboard/server.js"]
