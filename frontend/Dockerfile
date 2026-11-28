# syntax=docker/dockerfile:1

FROM node:20.18.1-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build


FROM nginxinc/nginx-unprivileged:1.27.3-alpine AS runtime

ENV API_BASE_URL="http://localhost:8005"

USER root
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY nginx/40-config.sh /docker-entrypoint.d/40-config.sh

RUN chmod 755 /docker-entrypoint.d/40-config.sh \
    && touch /usr/share/nginx/html/config.js \
    && chown -R 101:101 /usr/share/nginx/html /etc/nginx/conf.d /etc/nginx/templates

USER 101:101

EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=5 \
    CMD ["wget", "-q", "--spider", "http://127.0.0.1:3000/"]
