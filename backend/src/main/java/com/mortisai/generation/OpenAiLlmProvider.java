package com.mortisai.generation;

import java.io.*;
import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.*;
import java.util.function.Consumer;
import org.springframework.stereotype.Component;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.databind.ObjectMapper;

@Component
public class OpenAiLlmProvider implements LlmProvider {
    private static final Logger log = LoggerFactory.getLogger(OpenAiLlmProvider.class);
    private final LlmSettings settings;
    private final ObjectMapper json;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).followRedirects(HttpClient.Redirect.NEVER).build();
    public OpenAiLlmProvider(LlmSettings settings, ObjectMapper json) { this.settings = settings; this.json = json; }
    @Override public void checkConfiguration() {
        if (settings.apiKey.isBlank()) throw new GenerationFailure("configuration");
        URI base;
        try { base = URI.create(settings.baseUrl); } catch (IllegalArgumentException e) { throw new GenerationFailure("configuration"); }
        boolean official = "https".equals(base.getScheme()) && "api.openai.com".equals(base.getHost()) && (base.getPort() == -1 || base.getPort() == 443);
        boolean fixture = "http".equals(base.getScheme()) && "127.0.0.1".equals(base.getHost());
        if ((!official && !fixture) || base.getUserInfo() != null || base.getQuery() != null || base.getFragment() != null || settings.model.isBlank()) throw new GenerationFailure("configuration");
    }
    @Override public String generate(ConversationContextBuilder.Context context, Cancellation cancellation, Consumer<String> delta) {
        checkConfiguration();
        var request = HttpRequest.newBuilder(URI.create(settings.baseUrl.replaceAll("/$", "") + "/responses"))
                .timeout(Duration.ofSeconds(settings.timeoutSeconds))
                .header("Authorization", "Bearer " + settings.apiKey).header("Content-Type", "application/json").header("Accept", "text/event-stream")
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(Map.of("model", settings.model, "input", context.input(), "stream", true, "store", false, "max_output_tokens", settings.outputTokens)))).build();
        var future = http.sendAsync(request, HttpResponse.BodyHandlers.ofInputStream());
        cancellation.onCancel(() -> future.cancel(true));
        try {
            var response = future.get(settings.timeoutSeconds, TimeUnit.SECONDS);
            try (var body = response.body()) {
                cancellation.onCancel(() -> { try { body.close(); } catch (IOException e) { /* Transport is already closed. */ } });
                if (response.statusCode() != 200) {
                    String errorCode = "";
                    try { errorCode = json.readTree(body.readNBytes(16384)).path("error").path("code").asText(); }
                    catch (RuntimeException ignored) { /* Non-JSON provider error: classify by HTTP status. */ }
                    String kind = classifyError(response.statusCode(),errorCode);
                    log.warn("OpenAI request rejected (HTTP {}, category {})",response.statusCode(),kind);
                    throw new GenerationFailure(kind);
                }
                if (!response.headers().firstValue("content-type").orElse("").contains("text/event-stream")) throw new GenerationFailure("unexpected");
                StringBuilder text = new StringBuilder(); boolean[] completed = {false};
                readEvents(body, data -> {
                    if (cancellation.isCancelled()) throw new GenerationFailure("cancelled");
                    var event = json.readTree(data);
                    switch (event.path("type").asText()) {
                        case "response.output_text.delta" -> {
                            if (!event.path("delta").isString()) throw new GenerationFailure("unexpected");
                            String part = event.path("delta").asText();
                            if (text.length() + part.length() > 16000) throw new GenerationFailure("outputLimit");
                            text.append(part); delta.accept(part);
                        }
                        case "response.completed" -> {
                            if (!"completed".equals(event.path("response").path("status").asText()) || text.toString().isBlank()) throw new GenerationFailure("unexpected");
                            completed[0] = true;
                        }
                        case "response.incomplete" -> throw new GenerationFailure("outputLimit");
                        case "response.failed", "error" -> {
                            var error = event.path("type").asText().equals("response.failed") ? event.path("response").path("error") : event;
                            String code = error.path("code").asText();
                            if (code.isEmpty()) code = event.path("error").path("code").asText();
                            String kind = classifyError(0,code);
                            log.warn("OpenAI stream failed (category {})",kind);
                            throw new GenerationFailure(kind);
                        }
                        case "response.refusal.delta", "response.refusal.done" -> throw new GenerationFailure("refused");
                        default -> { /* Provider lifecycle events contain no displayable text. */ }
                    }
                }, () -> completed[0]);
                if (!completed[0]) throw new GenerationFailure("interrupted");
                return text.toString();
            }
        } catch (GenerationFailure e) { throw e; }
        catch (TimeoutException | HttpTimeoutException e) { future.cancel(true); throw new GenerationFailure("timeout"); }
        catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new GenerationFailure("cancelled"); }
        catch (CancellationException e) { throw new GenerationFailure("cancelled"); }
        catch (ExecutionException | IOException e) { throw new GenerationFailure(cancellation.isCancelled() ? "cancelled" : e.getCause() instanceof HttpTimeoutException ? "timeout" : "providerUnavailable"); }
        catch (RuntimeException e) { throw new GenerationFailure("unexpected"); }
    }
    // Never return provider messages: they may contain prompt text or credentials.
    static String classifyError(int status,String code) {
        return switch(code) {
            case "insufficient_quota", "credit_balance_exhausted", "billing_hard_limit_reached" -> "quotaExceeded";
            case "invalid_api_key", "authentication_error" -> "authentication";
            case "model_not_found" -> "modelUnavailable";
            case "insufficient_permissions", "permission_denied", "unsupported_country_region_territory" -> "permissionDenied";
            case "rate_limit_exceeded", "rate_limit_error" -> "rateLimited";
            case "invalid_request_error", "unsupported_parameter", "invalid_parameter" -> "providerRequest";
            default -> switch(status) {
                case 401 -> "authentication";
                case 403 -> "permissionDenied";
                case 404 -> "modelUnavailable";
                case 400,422 -> "providerRequest";
                case 429 -> "rateLimited";
                case 408,504 -> "timeout";
                default -> "providerUnavailable";
            };
        };
    }
    // UTF-8 reader handles split code points; CR, LF, multiline data, comments,
    // and arbitrary transport chunks are independent of SSE event boundaries.
    static void readEvents(InputStream input, Consumer<String> consumer, java.util.function.BooleanSupplier done) throws IOException {
        var reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8));
        StringBuilder line = new StringBuilder(), data = new StringBuilder(); boolean cr = false;
        int ch;
        while (!done.getAsBoolean() && (ch = reader.read()) != -1) {
            if (cr && ch == '\n') { cr = false; continue; }
            cr = ch == '\r';
            if (ch == '\n' || ch == '\r') {
                String value = line.toString(); line.setLength(0);
                if (value.isEmpty()) { if (!data.isEmpty()) { consumer.accept(data.substring(0,data.length()-1)); data.setLength(0); } }
                else if (value.startsWith("data:")) data.append(value.substring(5).replaceFirst("^ ", "")).append('\n');
            } else line.append((char) ch);
            if (line.length() + data.length() > 256000) throw new GenerationFailure("unexpected");
        }
    }
}
