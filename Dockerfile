# syntax=docker/dockerfile:1
# Staging image: build with Bun, run on Node. The app connects as app_user;
# migrations and role bootstrap run as the owner from the same image.

FROM oven/bun:1 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

FROM oven/bun:1 AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# NEXT_PUBLIC_* are inlined at build time; the other three are checked here and
# read again at runtime.
ARG NEXT_PUBLIC_BRAND_DOMAIN
ARG NEXT_PUBLIC_SUPPORT_EMAIL
ARG NEXT_PUBLIC_EMAIL_FROM
ARG NEXT_PUBLIC_LEGAL_ENTITY
ARG NEXT_PUBLIC_APP_URL
ARG AUTH_CALLBACK_URL
ARG PADDLE_WEBHOOK_URL
ENV NEXT_PUBLIC_BRAND_DOMAIN=$NEXT_PUBLIC_BRAND_DOMAIN \
    NEXT_PUBLIC_SUPPORT_EMAIL=$NEXT_PUBLIC_SUPPORT_EMAIL \
    NEXT_PUBLIC_EMAIL_FROM=$NEXT_PUBLIC_EMAIL_FROM \
    NEXT_PUBLIC_LEGAL_ENTITY=$NEXT_PUBLIC_LEGAL_ENTITY \
    NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL \
    AUTH_CALLBACK_URL=$AUTH_CALLBACK_URL \
    PADDLE_WEBHOOK_URL=$PADDLE_WEBHOOK_URL \
    NODE_ENV=production

RUN bun run build

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/.next ./.next
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/next.config.ts ./next.config.ts
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/db ./db

EXPOSE 3000
# Inside the container the app must listen on all interfaces; the compose file
# publishes it on 127.0.0.1 only.
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]
