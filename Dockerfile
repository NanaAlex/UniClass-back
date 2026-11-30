# Imagem da API com o motor de geração do horário (SWI-Prolog).
# O App Service roda esta imagem; o deploy é feito pelo .github/workflows/deploy-azure.yml.

# ---- 1. Compila o TypeScript
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# ---- 2. Imagem final: Node + SWI-Prolog
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends swi-prolog-nox \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# O motor procura prolog/executar.pl a partir da raiz do projeto (src/motor/supervisor.ts)
COPY prolog ./prolog
EXPOSE 8080
USER node
CMD ["node", "dist/server.js"]
