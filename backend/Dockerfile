# syntax=docker/dockerfile:1
# Context: backend/. Pin reviewed image digests for a release.
ARG JDK_IMAGE=eclipse-temurin:25.0.5_8-jdk-noble
ARG JRE_IMAGE=eclipse-temurin:25.0.5_8-jre-noble
FROM ${JDK_IMAGE} AS build
WORKDIR /workspace
COPY .mvn .mvn
COPY mvnw pom.xml ./
COPY src/main ./src/main
# Packaging only: no integration profile, application startup, or installation CLI.
RUN chmod +x mvnw && ./mvnw --batch-mode --no-transfer-progress -Dmaven.test.skip=true package

FROM ${JRE_IMAGE} AS runtime
RUN groupadd --gid 10001 mortis \
    && useradd --uid 10001 --gid mortis --no-create-home --shell /usr/sbin/nologin mortis \
    && mkdir -p /app /var/lib/mortis/portraits \
    && chown mortis:mortis /var/lib/mortis/portraits \
    && chmod 0700 /var/lib/mortis/portraits
WORKDIR /app
ENV APP_HOST=0.0.0.0 \
    APP_PORT=8080 \
    SESSION_COOKIE_SECURE=true \
    PORTRAIT_STORAGE_DIR=/var/lib/mortis/portraits \
    CHAT_IMAGE_STORAGE_DIR=/var/lib/mortis/portraits/chat-images \
    GALLERY_STORAGE_DIR=/var/lib/mortis/portraits/gallery
# Full JRE retains java.desktop/ImageIO, CA certificates and Linux filesystem support.
COPY --from=build /workspace/target/mortis-ai-backend-0.0.1-SNAPSHOT.jar /app/app.jar
USER mortis
EXPOSE 8080
# Arguments supplied by the installer service reach the existing CLI directly.
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
