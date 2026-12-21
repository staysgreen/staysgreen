# Production image for apps/statuspage (Next.js standalone output).
FROM node:26-alpine AS builder

RUN npm install --global pnpm@12.26.0

WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/statuspage/package.json apps/statuspage/
COPY packages/ui/package.json packages/ui/
COPY packages/status-page-themes/package.json packages/status-page-themes/
RUN pnpm install --frozen-lockfile --filter @staysgreen/statuspage...

COPY apps/statuspage apps/statuspage
COPY packages/ui packages/ui
COPY packages/status-page-themes packages/status-page-themes
RUN pnpm --filter @staysgreen/statuspage build

FROM node:26-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3002
ENV HOSTNAME=0.0.0.0

COPY --from=builder /repo/apps/statuspage/.next/standalone ./
COPY --from=builder /repo/apps/statuspage/.next/static ./apps/statuspage/.next/static

EXPOSE 3002
CMD ["node", "apps/statuspage/server.js"]
