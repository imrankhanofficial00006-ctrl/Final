# Abdul MD — Railway (Dockerfile automatically detect hoti hai)
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg python3 make g++ git curl ca-certificates fonts-noto-color-emoji \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json .npmrc ./
RUN npm install --include=optional --no-audit --no-fund --legacy-peer-deps

COPY . .
RUN mkdir -p bin \
 && (curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o bin/yt-dlp && chmod +x bin/yt-dlp || echo "yt-dlp download skipped")
# Starting data alag rakhein; boot par Volume mein copy/link hota hai (lib/datadir.js)
RUN mv database database.seed && cp -r database.seed database

ENV NODE_ENV=production NO_BANNER=1 TZ=Asia/Karachi
CMD ["node", "start.js"]
