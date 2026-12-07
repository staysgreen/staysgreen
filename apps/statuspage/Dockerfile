# Production image for apps/statuspage (Next.js standalone output).
FROM node:22-alpine AS builder

RUN corepack enable && corepack prepare pnpm@12.23.0 --activate

WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/statuspage/package.json apps/statuspage/
RUN pnpm install --frozen-lockfile --filter @staysgreen/statuspage...

COPY apps/statuspage apps/statuspage
RUN pnpm --filter @staysgreen/statuspage build

FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3002
ENV HOSTNAME=0.0.0.0

COPY --from=builder /repo/apps/statuspage/.next/standalone ./
COPY --from=builder /repo/apps/statuspage/.next/static ./apps/statuspage/.next/static

EXPOSE 3002
CMD ["node", "apps/statuspage/server.js"]
