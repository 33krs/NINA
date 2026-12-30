# The NINA application: the API, the static frontend and what migrations need.
# compose.app.yml runs it.
FROM node:24-bookworm-slim AS base
WORKDIR /app
# Prisma and the local keys need it.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

FROM base AS build

# Dependencies first, so a change in the code does not install them again.
COPY package.json package-lock.json turbo.json ./
COPY apps/api/package.json apps/api/
COPY apps/frontend/package.json apps/frontend/
COPY packages packages
RUN npm ci

COPY apps apps
RUN npm --workspace @nina/api exec -- prisma generate --schema prisma/schema.prisma \
  && npm --workspace @nina/api run build \
  && npm --workspace @nina/frontend run build:static

# What running needs: without the frontend's own dependencies and the npm cache.
FROM base
# npm runs the migrations and must not call out to look for a newer npm.
ENV NPM_CONFIG_UPDATE_NOTIFIER=false
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/apps/api apps/api
COPY --from=build /app/apps/frontend/out apps/frontend/out
COPY docker docker
COPY --chmod=755 docker/nina.sh /usr/local/bin/nina
# New volumes take these owners, so the app writes its keys without being root.
RUN install -d -o node -g node -m 700 /var/lib/nina/db /var/lib/nina/keys

USER node
ENTRYPOINT ["nina"]
CMD ["start"]
