FROM node:22-alpine
WORKDIR /app
COPY server.js dashboard.html ./
ENV PORT=8787 DATA_FILE=/data/data.json
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8787
HEALTHCHECK CMD wget -qO- http://localhost:8787/healthz || exit 1
CMD ["node", "server.js"]
