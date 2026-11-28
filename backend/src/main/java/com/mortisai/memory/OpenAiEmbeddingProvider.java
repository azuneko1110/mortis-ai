package com.mortisai.memory;

import com.mortisai.generation.Cancellation;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.*;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

@Component
public class OpenAiEmbeddingProvider implements EmbeddingProvider {
    private final SemanticSettings settings;
    private final com.mortisai.security.AccountSessions accounts;
    private final ObjectMapper json;
    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(3))
            .followRedirects(HttpClient.Redirect.NEVER)
            .build();

    public OpenAiEmbeddingProvider(
            SemanticSettings settings, ObjectMapper json, com.mortisai.security.AccountSessions accounts) {
        this.accounts = accounts;
        this.settings = settings;
        this.json = json;
    }

    public String model() {
        return "openai/" + settings.model;
    }

    public int dimensions() {
        return settings.dimensions;
    }

    public void validate() {
        if (!settings.enabled
                || !"openai".equals(settings.provider)
                || settings.key.isBlank()
                || settings.key.contains("\n")
                || settings.key.contains("\r")) throw new IllegalStateException("Embedding configuration unavailable");
        int max = switch (settings.model) {
            case "text-embedding-3-small" -> 1536;
            case "text-embedding-3-large" -> 3072;
            default -> 0;
        };
        if (settings.dimensions < 1 || settings.dimensions > max)
            throw new IllegalStateException("Embedding model/dimensions unsupported");
        var uri = URI.create(settings.baseUrl);
        boolean official = "https".equals(uri.getScheme())
                && "api.openai.com".equals(uri.getHost())
                && (uri.getPort() == -1 || uri.getPort() == 443);
        boolean fixture = "http".equals(uri.getScheme()) && "127.0.0.1".equals(uri.getHost());
        if ((!official && !fixture) || uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null)
            throw new IllegalStateException("Embedding endpoint unsupported");
    }

    public double[] embed(String text, Cancellation cancellation) {
        accounts.verify();
        validate();
        if (text == null || text.isBlank() || text.length() > 2000 || cancellation.isCancelled())
            throw new IllegalStateException("Embedding input unavailable");
        var request = HttpRequest.newBuilder(URI.create(settings.baseUrl.replaceAll("/$", "") + "/embeddings"))
                .timeout(Duration.ofSeconds(settings.timeoutSeconds))
                .header("Authorization", "Bearer " + settings.key)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(Map.of(
                        "model",
                        settings.model,
                        "input",
                        text,
                        "dimensions",
                        settings.dimensions,
                        "encoding_format",
                        "float"))))
                .build();
        var future = http.sendAsync(request, HttpResponse.BodyHandlers.ofInputStream());
        cancellation.onCancel(() -> future.cancel(true));
        // Cover both headers and body. No raw provider error or input is logged.
        var timeout = CompletableFuture.delayedExecutor(settings.timeoutSeconds, TimeUnit.SECONDS);
        var finished = new java.util.concurrent.atomic.AtomicBoolean();
        var expired = new java.util.concurrent.atomic.AtomicBoolean();
        var stream = new java.util.concurrent.atomic.AtomicReference<java.io.InputStream>();
        timeout.execute(() -> {
            if (!finished.get()) {
                expired.set(true);
                future.cancel(true);
                var body = stream.get();
                if (body != null)
                    try {
                        body.close();
                    } catch (java.io.IOException ignored) {
                    }
            }
        });
        try {
            var response = future.get(settings.timeoutSeconds, TimeUnit.SECONDS);
            try (var body = response.body()) {
                stream.set(body);
                if (expired.get()) throw new IllegalStateException("Embedding timed out");
                cancellation.onCancel(() -> {
                    try {
                        body.close();
                    } catch (java.io.IOException ignored) {
                    }
                });
                if (response.statusCode() != 200)
                    throw new IllegalStateException("Embedding provider rejected request");
                byte[] bytes = body.readNBytes(262145);
                if (bytes.length > 262144 || cancellation.isCancelled())
                    throw new IllegalStateException("Embedding response invalid");
                var root = json.readTree(bytes);
                var data = root.path("data");
                if (!settings.model.equals(root.path("model").asText())
                        || !data.isArray()
                        || data.size() != 1
                        || data.get(0).path("index").asInt(-1) != 0)
                    throw new IllegalStateException("Embedding response invalid");
                var vector = data.get(0).path("embedding");
                if (!vector.isArray() || vector.size() != settings.dimensions)
                    throw new IllegalStateException("Embedding dimensions mismatch");
                var result = new double[settings.dimensions];
                double norm = 0;
                for (int i = 0; i < result.length; i++) {
                    if (!vector.get(i).isNumber()) throw new IllegalStateException("Embedding value invalid");
                    result[i] = vector.get(i).asDouble();
                    if (!Double.isFinite(result[i]) || Math.abs(result[i]) > 1e10)
                        throw new IllegalStateException("Embedding value invalid");
                    norm += result[i] * result[i];
                }
                if (norm <= 0 || !Double.isFinite(norm)) throw new IllegalStateException("Embedding vector empty");
                return result;
            }
        } catch (InterruptedException e) {
            future.cancel(true);
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Embedding interrupted");
        } catch (Exception e) {
            future.cancel(true);
            throw new IllegalStateException("Embedding unavailable");
        } finally {
            finished.set(true);
        }
    }
}
