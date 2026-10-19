# Build stage
FROM oven/bun:1-alpine AS builder

WORKDIR /app

# Copy workspace manifests first for better layer caching
COPY package.json bun.lock ./
COPY packages/*/package.json ./packages/
COPY apps/*/package.json ./apps/

# Install only what the web app needs
RUN bun install --frozen-lockfile --filter '@jh/web'

# Copy web source
COPY apps/web/ ./apps/web/
RUN mkdir -p apps/web/public

# Build
RUN cd apps/web && bun run build

# Production stage
FROM nginx:alpine

COPY --from=builder /app/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
