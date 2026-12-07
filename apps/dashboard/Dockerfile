# Production image for apps/dashboard (Next.js standalone output).
FROM node:22-alpine AS builder

RUN corepack enable && corepack prepare pnpm@12.23.0 --activate

WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/dashboard/package.json apps/dashboard/
RUN pnpm install --frozen-lockfile --filter @staysgreen/dashboard...

COPY apps/dashboard apps/dashboard
RUN pnpm --filter @staysgreen/dashboard build

FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
ENV HOSTNAME=0.0.0.0

COPY --from=builder /repo/apps/dashboard/.next/standalone ./
COPY --from=builder /repo/apps/dashboard/.next/static ./apps/dashboard/.next/static
COPY --from=builder /repo/apps/dashboard/public ./apps/dashboard/public

EXPOSE 3001
CMD ["node", "apps/dashboard/server.js"]
