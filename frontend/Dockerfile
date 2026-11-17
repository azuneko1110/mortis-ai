# syntax=docker/dockerfile:1
# Context: frontend/. Release builds should override NODE_IMAGE with a reviewed digest.
ARG NODE_IMAGE=node:24.22.2-bookworm-slim
FROM ${NODE_IMAGE} AS base
WORKDIR /app
RUN npm install --global pnpm@10.13.1

# Build tooling includes native binaries; run it on the builder's architecture.
# Only portable build outputs cross stages; runtime dependencies stay target-native.
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS dependencies
WORKDIR /app
RUN npm install --global pnpm@10.13.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM dependencies AS build
COPY app ./app
COPY public ./public
COPY react-router.config.ts vite.config.ts tsconfig.json ./
RUN pnpm build

FROM base AS production-dependencies
ENV NODE_ENV=production
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile

FROM base AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=production-dependencies /app/package.json ./package.json
COPY --from=build /app/build/client ./build/client
COPY --from=build /app/build/server ./build/server
COPY server ./server
USER node
EXPOSE 3000
CMD ["pnpm", "start"]
