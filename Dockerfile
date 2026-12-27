# siesta-ui: the web UI of Siesta, as a Node server that serves the app and proxies /api to the
# Siesta API. Configure it at run time:
#
#   SIESTA_API_URL   where the API is, as seen from this container (default http://siesta-api:8000)
#   PORT             port to listen on (default 3000)
#   ORIGIN           public origin, e.g. https://siesta.example.org; only needed behind a reverse
#                    proxy that rewrites the Host header
#
# Build:  npm run docker:build    (labels the image with the API version it was built against)
# Publish: merge main into the `package` branch (.github/workflows/docker-image.yml)

# The build's output is plain JavaScript (the one runtime dependency, undici, has no native code),
# so it is built once on the builder's own platform; the final stage only copies files, which
# makes a multi-architecture image cheap to build without emulation.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ARG SIESTA_API_VERSION=unknown
ARG VERSION=dev
LABEL org.opencontainers.image.title="siesta-ui" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.source="https://github.com/siesta-tool/siesta-ui" \
      org.opencontainers.image.description="Web UI for the Siesta log-analysis API" \
      org.opencontainers.image.licenses="MIT" \
      io.siesta.api-version="${SIESTA_API_VERSION}"

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    SIESTA_API_URL=http://siesta-api:8000 \
    BODY_SIZE_LIMIT=Infinity

COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/" || exit 1
CMD ["node", "build"]
