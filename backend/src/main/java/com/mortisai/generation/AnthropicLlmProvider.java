package com.mortisai.generation;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.core.JsonValue;
import com.anthropic.core.Timeout;
import com.anthropic.errors.AnthropicIoException;
import com.anthropic.errors.AnthropicServiceException;
import com.anthropic.models.ErrorType;
import com.anthropic.models.beta.AnthropicBeta;
import com.anthropic.models.beta.messages.BetaCacheControlEphemeral;
import com.anthropic.models.beta.messages.BetaContentBlockParam;
import com.anthropic.models.beta.messages.BetaJsonOutputFormat;
import com.anthropic.models.beta.messages.BetaOutputConfig;
import com.anthropic.models.beta.messages.BetaRawMessageStreamEvent;
import com.anthropic.models.beta.messages.BetaStopReason;
import com.anthropic.models.beta.messages.BetaTextBlockParam;
import com.anthropic.models.beta.messages.MessageCreateParams;
import java.io.InterruptedIOException;
import java.net.URI;
import java.time.Duration;
import java.util.*;
import java.util.function.Consumer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Claude Messages API adapter built on the official Anthropic Java SDK. Prompt content is the same
 * as for the other providers; only the wire shape differs: application and character guidance go
 * in the top-level {@code system} field, and the transcript becomes user/assistant messages.
 */
public class AnthropicLlmProvider implements LlmProvider {
    private static final Logger log = LoggerFactory.getLogger(AnthropicLlmProvider.class);
    private static final Set<String> EFFORTS = Set.of("low", "medium", "high", "xhigh", "max");
    // Structured-output keywords the Messages API rejects; they move into the description instead.
    // The application still validates every parsed field itself.
    private static final Set<String> UNSUPPORTED_SCHEMA_KEYWORDS = Set.of(
            "minimum",
            "maximum",
            "exclusiveMinimum",
            "exclusiveMaximum",
            "multipleOf",
            "minLength",
            "maxLength",
            "maxItems");
    private static final int VISIBLE_TEXT_LIMIT = 16000;

    private final AnthropicSettings settings;
    private volatile AnthropicClient client;

    public AnthropicLlmProvider(AnthropicSettings settings) {
        this.settings = settings;
    }

    @Override
    public int timeoutSeconds() {
        return settings.timeoutSeconds;
    }

    @Override
    public void checkConfiguration() {
        String key = settings.apiKey;
        if (key.isBlank() || key.contains("\r") || key.contains("\n") || settings.model.isBlank())
            throw new GenerationFailure("configuration");
        if (!settings.effort.isEmpty() && !EFFORTS.contains(settings.effort))
            throw new GenerationFailure("configuration");
        URI base;
        try {
            base = URI.create(settings.baseUrl);
        } catch (IllegalArgumentException e) {
            throw new GenerationFailure("configuration");
        }
        boolean official = "https".equals(base.getScheme())
                && "api.anthropic.com".equals(base.getHost())
                && (base.getPort() == -1 || base.getPort() == 443);
        boolean fixture = "http".equals(base.getScheme()) && "127.0.0.1".equals(base.getHost());
        String path = base.getPath() == null ? "" : base.getPath();
        // The SDK appends /v1/messages itself, so a configured path would double it.
        if ((!official && !fixture)
                || base.getUserInfo() != null
                || base.getQuery() != null
                || base.getFragment() != null
                || !(path.isEmpty() || path.equals("/"))) throw new GenerationFailure("configuration");
    }

    @Override
    public String generate(
            ConversationContextBuilder.Context context, Cancellation cancellation, Consumer<String> delta) {
        return request(context, cancellation, delta, null);
    }

    @Override
    public String extract(
            ConversationContextBuilder.Context context, Cancellation cancellation, Map<String, Object> schema) {
        return request(context, cancellation, part -> {}, schema);
    }

    MessageCreateParams params(ConversationContextBuilder.Context context, Map<String, Object> schema) {
        var builder = MessageCreateParams.builder().model(settings.model).maxTokens(settings.outputTokens);
        // Same section labels as the xAI adapter, which also has a single system channel.
        var instructions = new StringBuilder();
        int stable = 0;
        String role = null;
        var blocks = new ArrayList<BetaContentBlockParam>();
        for (var turn : context.input()) {
            switch (turn.role()) {
                case "system", "developer" -> {
                    boolean unbroken = stable == instructions.length();
                    instructions.append(
                            turn.role().equals("system")
                                    ? "Application constraints:\n"
                                    : "Character guidance, subordinate to application constraints:\n");
                    int start = instructions.length();
                    instructions.append(turn.content()).append("\n\n");
                    if (unbroken)
                        stable = turn.stableLength() == turn.content().length()
                                ? instructions.length()
                                : start + turn.stableLength();
                }
                case "user", "assistant" -> {
                    // Consecutive turns of one role become text blocks of a single message, so
                    // their content is passed through unchanged without a joining separator.
                    if (role != null && !role.equals(turn.role())) {
                        addMessage(builder, role, blocks);
                        blocks = new ArrayList<>();
                    }
                    role = turn.role();
                    // Images precede their text, as Anthropic recommends for vision prompts.
                    for (var image : turn.images()) blocks.add(image(image));
                    blocks.add(BetaContentBlockParam.ofText(turn.content()));
                }
                default -> throw new GenerationFailure("providerRequest");
            }
        }
        if (role != null) addMessage(builder, role, blocks);
        if (!instructions.isEmpty()) {
            // Replies reuse the application rules and persona, so they are cached; the character's current state
            // follows in its own block. Background extractions are too rare to earn back a cache write.
            if (schema == null) builder.systemOfBetaTextBlockParams(cachedSystem(instructions.toString(), stable));
            else builder.system(instructions.toString());
        }
        var output = BetaOutputConfig.builder();
        boolean hasOutputConfig = false;
        if (!settings.effort.isEmpty()) {
            output.effort(BetaOutputConfig.Effort.of(settings.effort));
            hasOutputConfig = true;
        }
        if (schema != null) {
            var converted = BetaJsonOutputFormat.Schema.builder();
            supportedSchema(schema)
                    .forEach((name, value) -> converted.putAdditionalProperty(name, JsonValue.from(value)));
            output.format(BetaJsonOutputFormat.of(converted.build()));
            hasOutputConfig = true;
        }
        if (hasOutputConfig) builder.outputConfig(output.build());
        if (settings.fallbacks) {
            // A declined request is retried server-side on the model Anthropic recommends for its
            // refusal category; streamed text continues on the same stream.
            builder.addBeta(AnthropicBeta.SERVER_SIDE_FALLBACK_2026_07_01).fallbacksDefault();
        }
        return builder.build();
    }

    private static List<BetaTextBlockParam> cachedSystem(String text, int stable) {
        var blocks = new ArrayList<BetaTextBlockParam>();
        blocks.add(BetaTextBlockParam.builder()
                .text(text.substring(0, stable))
                .cacheControl(BetaCacheControlEphemeral.builder().build())
                .build());
        if (stable < text.length())
            blocks.add(BetaTextBlockParam.builder().text(text.substring(stable)).build());
        return blocks;
    }

    private static BetaContentBlockParam image(ConversationContextBuilder.ModelImage image) {
        var type = switch (image.mediaType()) {
            case "image/jpeg" -> com.anthropic.models.beta.messages.BetaBase64ImageSource.MediaType.IMAGE_JPEG;
            case "image/png" -> com.anthropic.models.beta.messages.BetaBase64ImageSource.MediaType.IMAGE_PNG;
            default -> throw new GenerationFailure("providerRequest");
        };
        return BetaContentBlockParam.ofImage(com.anthropic.models.beta.messages.BetaImageBlockParam.builder()
                .source(com.anthropic.models.beta.messages.BetaBase64ImageSource.builder()
                        .mediaType(type)
                        .data(java.util.Base64.getEncoder().encodeToString(image.data()))
                        .build())
                .build());
    }

    private static void addMessage(
            MessageCreateParams.Builder builder, String role, List<BetaContentBlockParam> blocks) {
        if (role.equals("user")) builder.addUserMessageOfContentBlockParams(blocks);
        else builder.addAssistantMessageOfContentBlockParams(blocks);
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> supportedSchema(Map<String, Object> schema) {
        var result = new LinkedHashMap<String, Object>();
        var moved = new ArrayList<String>();
        for (var entry : new TreeMap<>(schema).entrySet()) {
            String name = entry.getKey();
            Object value = entry.getValue();
            if (UNSUPPORTED_SCHEMA_KEYWORDS.contains(name)) moved.add(name + ": " + value);
            else if (name.equals("minItems") && value instanceof Number n && n.longValue() > 1)
                moved.add(name + ": " + value);
            else if (name.equals("properties") && value instanceof Map<?, ?> properties) {
                var converted = new LinkedHashMap<String, Object>();
                new TreeMap<>((Map<String, Object>) properties)
                        .forEach((key, property) -> converted.put(
                                key,
                                property instanceof Map<?, ?> p ? supportedSchema((Map<String, Object>) p) : property));
                result.put(name, converted);
            } else if (value instanceof Map<?, ?> nested)
                result.put(name, supportedSchema((Map<String, Object>) nested));
            else result.put(name, value);
        }
        if (!moved.isEmpty()) {
            String constraint = "{" + String.join(", ", moved) + "}";
            Object description = result.get("description");
            result.put("description", description == null ? constraint : description + " " + constraint);
        }
        return result;
    }

    private AnthropicClient client() {
        var current = client;
        if (current != null) return current;
        synchronized (this) {
            if (client == null) {
                var timeout = Duration.ofSeconds(settings.timeoutSeconds);
                client = AnthropicOkHttpClient.builder()
                        .apiKey(settings.apiKey)
                        .baseUrl(settings.baseUrl.replaceAll("/$", ""))
                        // GenerationPermits and the callers own retry policy and deadlines.
                        .maxRetries(0)
                        .timeout(Timeout.builder()
                                .connect(Duration.ofSeconds(Math.min(10, settings.timeoutSeconds)))
                                .read(timeout)
                                .write(timeout)
                                .request(timeout)
                                .build())
                        .build();
            }
            return client;
        }
    }

    private String request(
            ConversationContextBuilder.Context context,
            Cancellation cancellation,
            Consumer<String> delta,
            Map<String, Object> schema) {
        checkConfiguration();
        if (cancellation.isCancelled()) throw new GenerationFailure("cancelled");
        var params = params(context, schema);
        var text = new StringBuilder();
        try (var stream = client().beta().messages().createStreaming(params)) {
            cancellation.onCancel(stream::close);
            BetaStopReason stopReason = null;
            boolean stopped = false;
            for (BetaRawMessageStreamEvent event : stream) {
                if (cancellation.isCancelled()) throw new GenerationFailure("cancelled");
                if (event.isMessageStart()) {
                    var usage = event.asMessageStart().message().usage();
                    log.debug(
                            "Anthropic input tokens: uncached={}, cache read={}, cache write={}",
                            usage.inputTokens(),
                            usage.cacheReadInputTokens().orElse(0L),
                            usage.cacheCreationInputTokens().orElse(0L));
                } else if (event.isContentBlockDelta()) {
                    // Only visible text reaches the UI; thinking, signatures and fallback
                    // boundary blocks are ignored.
                    var part = event.asContentBlockDelta().delta().text();
                    if (part.isEmpty()) continue;
                    String value = part.get().text();
                    if (text.length() + value.length() > VISIBLE_TEXT_LIMIT) throw new GenerationFailure("outputLimit");
                    text.append(value);
                    delta.accept(value);
                } else if (event.isMessageDelta()) {
                    var reason = event.asMessageDelta().delta().stopReason();
                    if (reason.isPresent()) stopReason = reason.get();
                } else if (event.isMessageStop()) {
                    stopped = true;
                    break;
                }
            }
            if (cancellation.isCancelled()) throw new GenerationFailure("cancelled");
            if (!stopped) throw new GenerationFailure("interrupted");
            if (BetaStopReason.REFUSAL.equals(stopReason)) throw new GenerationFailure("refused");
            if (BetaStopReason.MAX_TOKENS.equals(stopReason)) throw new GenerationFailure("outputLimit");
            if (BetaStopReason.MODEL_CONTEXT_WINDOW_EXCEEDED.equals(stopReason))
                throw new GenerationFailure("providerRequest");
            if (!(BetaStopReason.END_TURN.equals(stopReason) || BetaStopReason.STOP_SEQUENCE.equals(stopReason))
                    || text.toString().isBlank()) throw new GenerationFailure("unexpected");
            return text.toString();
        } catch (GenerationFailure e) {
            throw e;
        } catch (AnthropicServiceException e) {
            if (cancellation.isCancelled()) throw new GenerationFailure("cancelled");
            String kind = errorKind(
                    e.statusCode(), e.errorType().orElse(null), e.apiMessage().orElse(""));
            // Never log the provider message, body, prompt or key.
            log.warn("Anthropic request rejected (HTTP {}, category {})", e.statusCode(), kind);
            throw new GenerationFailure(kind);
        } catch (AnthropicIoException e) {
            if (cancellation.isCancelled()) throw new GenerationFailure("cancelled");
            throw new GenerationFailure(isTimeout(e) ? "timeout" : "providerUnavailable");
        } catch (RuntimeException e) {
            if (cancellation.isCancelled()) throw new GenerationFailure("cancelled");
            throw new GenerationFailure(isTimeout(e) ? "timeout" : "unexpected");
        }
    }

    private static boolean isTimeout(Throwable error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause())
            if (cause instanceof InterruptedIOException) return true;
        return false;
    }

    static String errorKind(int status, ErrorType type, String message) {
        String description = message == null ? "" : message.toLowerCase(Locale.ROOT);
        // Only known credit phrases are matched; the original text is never exposed or logged.
        if (status == 402
                || ErrorType.BILLING_ERROR.equals(type)
                || description.contains("credit balance is too low")
                || description.contains("insufficient credit")) return "quotaExceeded";
        if (ErrorType.AUTHENTICATION_ERROR.equals(type)) return "authentication";
        if (ErrorType.PERMISSION_ERROR.equals(type)) return "permissionDenied";
        if (ErrorType.NOT_FOUND_ERROR.equals(type)) return "modelUnavailable";
        if (ErrorType.RATE_LIMIT_ERROR.equals(type)) return "rateLimited";
        if (ErrorType.TIMEOUT_ERROR.equals(type)) return "timeout";
        if (ErrorType.INVALID_REQUEST_ERROR.equals(type)) return "providerRequest";
        if (ErrorType.OVERLOADED_ERROR.equals(type) || ErrorType.API_ERROR.equals(type)) return "providerUnavailable";
        return switch (status) {
            case 401 -> "authentication";
            case 403 -> "permissionDenied";
            case 404 -> "modelUnavailable";
            case 400, 413, 422 -> "providerRequest";
            case 408, 504 -> "timeout";
            case 429 -> "rateLimited";
            default -> "providerUnavailable";
        };
    }
}
