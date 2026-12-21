FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev
COPY index.mjs db.mjs telegram.mjs ./
COPY miniapp ./miniapp
RUN mkdir -p /data
ENV PORT=43850
ENV SQLITE_PATH=/data/syncline.sqlite
EXPOSE 43850
CMD ["node", "index.mjs"]
