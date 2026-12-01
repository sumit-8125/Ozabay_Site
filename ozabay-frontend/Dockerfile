# syntax=docker/dockerfile:1

# ---- build (Vite) ----
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Khaali = same domain. /api aur /uploads Envoy Gateway seedha backend ko bhejta hai.
ARG VITE_API_BASE_URL=""
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
RUN npm run build

# ---- serve (nginx, non-root, port 8080) ----
FROM nginxinc/nginx-unprivileged:stable-alpine
COPY nginx.k8s.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
