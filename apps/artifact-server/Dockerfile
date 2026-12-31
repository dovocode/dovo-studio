FROM node:26-slim AS build
WORKDIR /workspace
RUN npm install --global pnpm@12.30.1
COPY .npmrc pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN pnpm fetch --config.ignore-scripts=true
COPY . .
RUN pnpm install --frozen-lockfile --offline --ignore-scripts
RUN pnpm --filter @dovo/artifact-server... -r build
RUN pnpm --filter @dovo/artifact-server deploy --prod --prefer-offline --ignore-scripts /out

FROM node:26-slim
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=build --chown=node:node /out .
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
