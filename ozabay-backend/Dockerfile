# syntax=docker/dockerfile:1

# ---- dependencies (sirf production) ----
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# ---- runtime ----
FROM node:24-alpine
ENV NODE_ENV=production \
    PORT=3000
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Files root ke hain (read-only), app "node" user (uid 1000) se chalti hai
USER 1000:1000
EXPOSE 3000
CMD ["node", "server.js"]
