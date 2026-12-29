# The web app as one small image: build it, then keep only what running it needs.
FROM node:24-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 DATA_DIR=/data
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/db ./db
COPY --from=build /app/server/setup.mjs ./server/setup.mjs
# Photos live in /data (a Docker volume); the app does not run as root.
RUN mkdir -p /data/photos .next/cache && chown -R node:node /data .next/cache
USER node
EXPOSE 3000
CMD ["node", "server.js"]
