FROM node:24-bookworm AS builder
WORKDIR /app

COPY package.json yarn.lock ./
RUN yarn install --frozen-lockfile --ignore-engines

COPY tsconfig.json ./
COPY src ./src
COPY game ./game
RUN yarn build

FROM node:24-bookworm
WORKDIR /app

COPY package.json yarn.lock ./
RUN yarn install --frozen-lockfile --ignore-engines --production

COPY --from=builder /app/dist ./dist
COPY src/views ./src/views
COPY src/public ./src/public
COPY numbers ./numbers

ENV DATA_DIR=/app/data
VOLUME /app/data
EXPOSE 3000

CMD ["yarn", "start"]
