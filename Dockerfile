# Multi-stage build for Research Studio (Frontend SPA + Python FastAPI/MCP Core + Bundled Demo Sandbox)
# Zero secrets or .env files are copied into the image.

# Stage 1: Build React + BoardUI SPA
FROM node:22-slim AS web-builder
WORKDIR /app/apps/studio-web
RUN corepack enable && corepack prepare pnpm@10 --activate
COPY apps/studio-web/package.json apps/studio-web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY apps/studio-web ./
RUN pnpm run build

# Stage 2: Runtime Python + uv + bundled examples
FROM python:3.12-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_LINK_MODE=copy \
    STUDIO_DEMO_MODE=1 \
    STUDIO_DISABLE_ACP=1 \
    STUDIO_WEB_DIST_DIR=/app/apps/studio-web/dist \
    PORT=8080

WORKDIR /app
RUN pip install --no-cache-dir uv

COPY pyproject.toml uv.lock ./
COPY packages ./packages
RUN uv sync --frozen --no-dev

COPY examples ./examples
COPY --from=web-builder /app/apps/studio-web/dist ./apps/studio-web/dist

EXPOSE 8080
CMD ["sh", "-c", "uv run --no-sync studio serve --demo --host 0.0.0.0 --port ${PORT:-8080}"]
