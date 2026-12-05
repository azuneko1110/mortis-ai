package com.mortisai.generation;

import java.io.*;
import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.*;
import java.util.function.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

// Shared wire transport only. Each adapter owns its request and error dialect.
final class ResponsesApiTransport {
    record Connection(String label, String apiKey, String baseUrl, String officialHost, int timeoutSeconds) {
        @Override
        public String toString() {
            return "Responses connection: " + label;
        }
    }

    private static final Logger log = LoggerFactory.getLogger(ResponsesApiTransport.class);
    private final ObjectMapper json;
    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .followRedirects(HttpClient.Redirect.NEVER)
            .build();

    ResponsesApiTransport(ObjectMapper json) {
        this.json = json;
    }

    static void validate(Connection c, String model) {
        if (c.apiKey().isBlank() || c.apiKey().contains("\r") || c.apiKey().contains("\n") || model.isBlank())
            throw new GenerationFailure("configuration");
        URI base;
        try {
            base = URI.create(c.baseUrl());
        } catch (IllegalArgumentException e) {
            throw new GenerationFailure("configuration");
        }
        boolean official = "https".equals(base.getScheme())
                && c.officialHost().equals(base.getHost())
                && (base.getPort() == -1 || base.getPort() == 443);
        boolean fixture = "http".equals(base.getScheme()) && "127.0.0.1".equals(base.getHost());
        if ((!official && !fixture)
                || base.getUserInfo() != null
                || base.getQuery() != null
                || base.getFragment() != null) throw new GenerationFailure("configuration");
    }

    String generate(
            Connection c,
            Map<String, Object> payload,
            Cancellation cancellation,
            Consumer<String> delta,
            BiFunction<Integer, JsonNode, String> errorKind) {
        return generate(c, payload, cancellation, delta, errorKind, event -> {});
    }
    // Optional observation only; ordinary application callers retain the original path.
    String generate(
            Connection c,
            Map<String, Object> payload,
            Cancellation cancellation,
            Consumer<String> delta,
            BiFunction<Integer, JsonNode, String> errorKind,
            Consumer<JsonNode> observer) {
        return generate(c, payload, cancellation, delta, errorKind, observer, error -> {});
    }

    String generate(
            Connection c,
            Map<String, Object> payload,
            Cancellation cancellation,
            Consumer<String> delta,
            BiFunction<Integer, JsonNode, String> errorKind,
            Consumer<JsonNode> observer,
            Consumer<HttpErrorDiagnostics> errorObserver) {
        var request = HttpRequest.newBuilder(URI.create(c.baseUrl().replaceAll("/$", "") + "/responses"))
                .timeout(Duration.ofSeconds(c.timeoutSeconds()))
                .header("Authorization", "Bearer " + c.apiKey())
                .header("Content-Type", "application/json")
                .header("Accept", "text/event-stream")
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(payload)))
                .build();
        var future = http.sendAsync(request, HttpResponse.BodyHandlers.ofInputStream());
        cancellation.onCancel(() -> future.cancel(true));
        try {
            var response = future.get(c.timeoutSeconds(), TimeUnit.SECONDS);
            try (var body = response.body()) {
                cancellation.onCancel(() -> {
                    try {
                        body.close();
                    } catch (IOException e) {
                        log.debug("Provider transport was already closed");
                    }
                });
                if (response.statusCode() != 200) {
                    JsonNode error = json.createObjectNode();
                    try {
                        error = json.readTree(body.readNBytes(16384));
                    } catch (RuntimeException ignored) {
                        /* Non-JSON provider error: classify by HTTP status. */
                    }
                    String kind =
                            errorKind.apply(response.statusCode(), error == null ? json.createObjectNode() : error);
                    // Observation must not change public failure semantics, including if the observer fails.
                    try {
                        errorObserver.accept(HttpErrorDiagnostics.sanitize(
                                response.statusCode(),
                                error == null ? json.createObjectNode() : error,
                                response.headers(),
                                kind));
                    } catch (RuntimeException ignored) {
                        /* Never log observer exceptions or provider data. */
                    }
                    log.warn("{} request rejected (HTTP {}, category {})", c.label(), response.statusCode(), kind);
                    throw new GenerationFailure(kind);
                }
                if (!response.headers().firstValue("content-type").orElse("").contains("text/event-stream"))
                    throw new GenerationFailure("unexpected");
                StringBuilder text = new StringBuilder();
                boolean[] completed = {false};
                readEvents(
                        body,
                        data -> {
                            if (cancellation.isCancelled()) throw new GenerationFailure("cancelled");
                            // Some compatible endpoints append this sentinel. It is not
                            // sufficient proof of successful generation on its own.
                            if ("[DONE]".equals(data)) return;
                            var event = json.readTree(data);
                            observer.accept(event);
                            switch (event.path("type").asText()) {
                                case "response.output_text.delta" -> {
                                    if (!event.path("delta").isString()) throw new GenerationFailure("unexpected");
                                    String part = event.path("delta").asText();
                                    if (text.length() + part.length() > 16000)
                                        throw new GenerationFailure("outputLimit");
                                    text.append(part);
                                    delta.accept(part);
                                }
                                case "response.completed" -> {
                                    if (!"completed"
                                                    .equals(event.path("response")
                                                            .path("status")
                                                            .asText())
                                            || text.toString().isBlank()) throw new GenerationFailure("unexpected");
                                    completed[0] = true;
                                }
                                case "response.incomplete" -> throw new GenerationFailure("outputLimit");
                                case "response.failed", "error" -> {
                                    var error = event.path("type").asText().equals("response.failed")
                                            ? event.path("response")
                                            : event;
                                    String kind = errorKind.apply(0, error);
                                    log.warn("{} stream failed (category {})", c.label(), kind);
                                    throw new GenerationFailure(kind);
                                }
                                case "response.refusal.delta", "response.refusal.done" ->
                                    throw new GenerationFailure("refused");
                                default -> {
                                    /* Reasoning/encrypted data and other lifecycle events never reach the UI. */
                                }
                            }
                        },
                        () -> completed[0]);
                if (!completed[0]) throw new GenerationFailure("interrupted");
                return text.toString();
            }
        } catch (GenerationFailure e) {
            throw e;
        } catch (TimeoutException | HttpTimeoutException e) {
            future.cancel(true);
            throw new GenerationFailure("timeout");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new GenerationFailure("cancelled");
        } catch (CancellationException e) {
            throw new GenerationFailure("cancelled");
        } catch (java.nio.charset.CharacterCodingException e) {
            throw new GenerationFailure(cancellation.isCancelled() ? "cancelled" : "unexpected");
        } catch (ExecutionException | IOException e) {
            throw new GenerationFailure(
                    cancellation.isCancelled()
                            ? "cancelled"
                            : e.getCause() instanceof HttpTimeoutException ? "timeout" : "providerUnavailable");
        } catch (RuntimeException e) {
            throw new GenerationFailure("unexpected");
        }
    }

    /**
     * Responses API input. Text-only turns keep their plain {@code {role, content}} shape; a turn with images becomes
     * an {@code input_text} part followed by one {@code input_image} data URL per image.
     */
    static List<Object> input(List<ConversationContextBuilder.Turn> turns) {
        var result = new ArrayList<Object>(turns.size());
        for (var turn : turns) {
            if (turn.images().isEmpty()) {
                result.add(turn);
                continue;
            }
            var parts = new ArrayList<Map<String, Object>>();
            parts.add(Map.of("type", "input_text", "text", turn.content()));
            for (var image : turn.images())
                parts.add(Map.of(
                        "type",
                        "input_image",
                        "image_url",
                        "data:" + image.mediaType() + ";base64,"
                                + java.util.Base64.getEncoder().encodeToString(image.data()),
                        "detail",
                        "auto"));
            result.add(Map.of("role", turn.role(), "content", parts));
        }
        return result;
    }

    static void readEvents(InputStream input, Consumer<String> consumer, BooleanSupplier done) throws IOException {
        var reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8.newDecoder()));
        StringBuilder line = new StringBuilder(), data = new StringBuilder();
        boolean cr = false;
        int ch;
        while (!done.getAsBoolean() && (ch = reader.read()) != -1) {
            if (cr && ch == '\n') {
                cr = false;
                continue;
            }
            cr = ch == '\r';
            if (ch == '\n' || ch == '\r') {
                String value = line.toString();
                line.setLength(0);
                if (value.isEmpty()) {
                    if (!data.isEmpty()) {
                        consumer.accept(data.substring(0, data.length() - 1));
                        data.setLength(0);
                    }
                } else if (value.startsWith("data:"))
                    data.append(value.substring(5).replaceFirst("^ ", "")).append('\n');
            } else line.append((char) ch);
            if (line.length() + data.length() > 256000) throw new GenerationFailure("unexpected");
        }
    }
}
