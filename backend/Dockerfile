FROM eclipse-temurin:21-jdk-alpine AS build
WORKDIR /build
COPY --chmod=0755 mvnw ./mvnw
COPY .mvn/ .mvn/
COPY pom.xml ./
COPY src/ src/
RUN --mount=type=cache,target=/root/.m2 \
    ./mvnw -B -ntp -Dmaven.test.skip=true package && \
    cp target/life-dashboard-backend-*.jar /application.jar

FROM eclipse-temurin:21-jre-alpine
RUN addgroup -g 10001 dashboard && adduser -D -H -u 10001 -G dashboard dashboard && \
    mkdir -p /var/lib/life-dashboard/book-covers /var/lib/life-dashboard/automatic-backups && \
    chown -R dashboard:dashboard /var/lib/life-dashboard
WORKDIR /app
COPY --from=build /application.jar application.jar
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/application.jar"]
