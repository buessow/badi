FROM node:18-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server.js badi.js ./
COPY public ./public

USER node
EXPOSE 8081

CMD ["node", "-r", "newrelic", "server.js"]
