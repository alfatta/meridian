# One image for the bot and the dashboard; compose picks the command.
# Config, secrets, state and logs live in the /data volume (MERIDIAN_STATE_DIR).

FROM node:24-slim AS web
WORKDIR /web
COPY dashboard/web/package.json dashboard/web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY dashboard/web ./
RUN npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production MERIDIAN_STATE_DIR=/data
# postinstall patches the Meteora SDK, so its script must exist before npm ci.
COPY package.json package-lock.json ./
COPY scripts ./scripts
RUN npm ci --omit=dev --no-audit --no-fund
COPY . .
COPY --from=web /web/dist ./dashboard/web/dist
CMD ["node", "index.js"]
