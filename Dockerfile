# One file, two images: "backend" (provider, shop and scripts) and "dashboard".
FROM node:26.15.1-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY services/provider/package.json services/provider/
COPY services/shop/package.json services/shop/
COPY dashboard/package.json dashboard/
RUN npm ci

FROM deps AS dashboard-build
COPY dashboard dashboard
RUN npm run build -w dashboard

FROM nginx:1.30.9-alpine AS dashboard
COPY dashboard/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=dashboard-build /app/dashboard/dist /usr/share/nginx/html

FROM node:26.15.1-alpine AS backend
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY services/provider/package.json services/provider/
COPY services/shop/package.json services/shop/
COPY dashboard/package.json dashboard/
# Only express and pg, without React and the build tools
RUN npm ci --omit=dev -w services/provider -w services/shop
COPY services services
COPY scripts scripts
COPY tests tests
USER node
CMD ["node", "--version"]
