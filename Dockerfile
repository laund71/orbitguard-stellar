FROM node:22-slim

WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --no-audit --no-fund
COPY src ./src
COPY tests ./tests
COPY demo.sh ./
RUN chmod +x demo.sh

CMD ["npm", "run", "demo"]
