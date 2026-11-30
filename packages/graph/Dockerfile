# The MCP server and triage service as one image (D26). Build from the kit root:
#
#   docker build -f packages/graph/Dockerfile -t graph-rag-kit/graph .
#
# Run it with the settings from .env.example (NEO4J_*, EMBEDDING_*, LLM_*,
# OIDC_*, CHAT_AUDIENCE) from the cloud's secret store; see docs/deploy/.

FROM node:24-slim AS build
WORKDIR /kit
ENV NX_DAEMON=false NX_NO_CLOUD=true NX_SKIP_NX_CACHE=true
COPY package.json package-lock.json nx.json tsconfig.base.json tsconfig.json ./
COPY packages/tools packages/tools
COPY packages/graph packages/graph
COPY skills/triage-judge skills/triage-judge
RUN npm ci --no-audit --no-fund && npx nx run graph:build

FROM node:24-slim
ENV NODE_ENV=production PORT=8080
WORKDIR /app
# The bundle has no dependencies to install; the skill is the judge's instructions.
COPY --from=build /kit/packages/graph/bundle/kit-graph.mjs ./kit-graph.mjs
COPY --from=build /kit/packages/graph/bundle/skills ./skills
USER node
EXPOSE 8080
ENTRYPOINT ["node", "/app/kit-graph.mjs"]
CMD ["serve", "--http"]
