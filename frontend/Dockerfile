FROM node:24-alpine AS build
WORKDIR /build
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . ./
RUN npm run build

FROM nginx:stable-alpine
COPY --from=nginx-config /default.conf /etc/nginx/conf.d/default.conf
COPY --from=nginx-config /locations.inc /etc/nginx/conf.d/life-dashboard.inc
COPY --from=nginx-config /https.conf /vpn-entrypoint.sh /opt/life-dashboard/
COPY --from=previous-assets / /usr/share/nginx/html/assets/
COPY --from=build /build/dist/ /usr/share/nginx/html/
COPY --from=build /build/dist/assets/ /opt/life-dashboard/build-assets/
