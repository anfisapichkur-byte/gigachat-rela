FROM node:24-alpine

WORKDIR /app
COPY --chown=node:node package.json server.mjs ./

ENV NODE_ENV=production
EXPOSE 8080

USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "const port = process.env.PORT || '8080'; fetch(`http://127.0.0.1:${port}/health`).then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "server.mjs"]
