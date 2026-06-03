FROM node:24-alpine

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4173
ENV DATA_DIR=/app/data

COPY package.json ./
RUN npm install --omit=dev
COPY server.cjs ./
COPY public ./public
COPY generator ./generator
COPY templates ./templates

RUN mkdir -p /app/data

EXPOSE 4173

CMD ["node", "server.cjs"]
