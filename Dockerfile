# ---- 画面をビルド ----
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- 実行用（サーバーが使うパッケージだけ） ----
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data NODE_NO_WARNINGS=1
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY shared ./shared
COPY --from=build /app/dist ./dist
# ./data をそのまま差し込む（bind mount）と持ち主が root になるので、起動時に node ユーザーへ渡してから権限を落とす
RUN mkdir -p /data /backups
EXPOSE 8080 8443
VOLUME ["/data", "/backups"]
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["sh", "-c", "chown -R node:node /data /backups 2>/dev/null; exec setpriv --reuid=node --regid=node --init-groups node server/main.ts"]
