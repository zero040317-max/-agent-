# Build stage: compile the TypeScript server and the React frontend.
FROM node:22-bookworm AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY server/package.json server/package.json
COPY web/package.json web/package.json
RUN npm install

COPY server server
COPY web web
RUN npm run build

# Runtime stage: slim image with the Codex CLI and built assets.
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production

RUN npm install -g @openai/codex@0.172.0

COPY --from=build /app/node_modules node_modules
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/server/package.json server/package.json
COPY --from=build /app/web/dist web/dist

RUN mkdir -p /app/data
EXPOSE 8080

CMD ["node", "server/dist/index.js"]
