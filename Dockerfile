FROM node:26-bookworm-slim
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0 \
    THUMBNAIL_DEPLOY_PROFILE=preview THUMBNAIL_ACCOUNTS_ENABLED=true \
    THUMBNAIL_ALLOW_LOCAL_DEV=false THUMBNAIL_DATA_DIR=/var/lib/samune-kobo \
    GENERATION_PROVIDER=mock OPENAI_IMAGE_ENABLED=false
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY backend ./backend
COPY frontend ./frontend
COPY shared ./shared
COPY assets/fonts ./assets/fonts
COPY scripts/start-deployment.mjs scripts/account-backup.mjs ./scripts/
RUN mkdir -p /var/lib/samune-kobo && chown node:node /var/lib/samune-kobo
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","scripts/start-deployment.mjs"]
