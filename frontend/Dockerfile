FROM node:24-alpine AS build
WORKDIR /build
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . ./
RUN npm run build

FROM nginx:stable-alpine
COPY --from=nginx-config /default.conf /etc/nginx/conf.d/default.conf
COPY --from=previous-assets / /usr/share/nginx/html/assets/
COPY --from=build /build/dist/ /usr/share/nginx/html/
COPY --from=build /build/dist/assets/ /opt/life-dashboard/build-assets/
