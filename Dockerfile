FROM 1panel/node:25.9.0

WORKDIR /app

COPY api ./api
COPY assets ./assets
COPY index.html server.mjs ./

ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

CMD ["node", "server.mjs"]
