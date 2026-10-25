# ====================================================================
# AEROTRACK PRODUCTION MULTI-STAGE DOCKERFILE
# ====================================================================

FROM node:18-alpine AS base
WORKDIR /usr/src/app

# Install dependencies with locked versions
COPY package*.json ./
RUN npm ci --only=production

# Bundle application source
COPY . .

# Expose standard application port
EXPOSE 3000

ENV NODE_ENV=production
ENV PORT=3000

# Run with non-root node user for security compliance
USER node

CMD ["node", "server.js"]
