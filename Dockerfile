FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci
COPY . .
ARG PUBLIC_SITE_ORIGIN=""
ENV PUBLIC_SITE_ORIGIN=$PUBLIC_SITE_ORIGIN NEXT_TELEMETRY_DISABLED=1
RUN DATABASE_URL=postgresql://build@127.0.0.1:1/build_only npx --no-install prisma generate && npm run build:local

FROM node:24-bookworm-slim
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get -o Acquire::Retries=3 update \
    && apt-get -o Acquire::Retries=3 install -y --no-install-recommends openssl ca-certificates chromium chromium-sandbox fonts-liberation \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app /app
RUN mkdir -p /srv/media /app/.next/cache && chown -R node:node /app/.next /srv/media
ARG PUBLIC_SITE_ORIGIN=""
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 BUILT_SITE_ORIGIN=$PUBLIC_SITE_ORIGIN PUBLIC_SITE_ORIGIN=$PUBLIC_SITE_ORIGIN PRIVATE_MEDIA_ROOT=/srv/media CHROMIUM_PATH=/usr/bin/chromium
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:3000/api/health',{signal:AbortSignal.timeout(3000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npm","start"]
