FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
COPY restaurants.json dishes.json intents.json ./
EXPOSE 3000
ENV PORT=3000
CMD ["npm","start"]
