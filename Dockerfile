# Multi-stage cloud-portable build
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
ARG VITE_BASE_PATH=/
ARG VITE_PYODIDE_INDEX_URL=https://cdn.jsdelivr.net/pyodide/v0.27.5/full/
ENV VITE_BASE_PATH=$VITE_BASE_PATH
ENV VITE_PYODIDE_INDEX_URL=$VITE_PYODIDE_INDEX_URL

RUN npm run build

FROM nginx:1.27-alpine AS runtime
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html
EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
