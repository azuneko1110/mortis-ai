package com.mortisai.generation;

import java.util.*;
import java.util.function.Consumer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

public class XaiGrokLlmProvider implements LlmProvider {
    private final XaiSettings settings;
    private final ResponsesApiTransport transport;
    private final Consumer<Map<String, Object>> requestObserver;
    private final Consumer<JsonNode> responseObserver;
    private final Consumer<HttpErrorDiagnostics> errorObserver;

    public XaiGrokLlmProvider(XaiSettings settings, ObjectMapper json) {
        this(settings, json, payload -> {}, event -> {});
    }
    // Package-private hook used by the test-only expression evaluation observer.
    XaiGrokLlmProvider(
            XaiSettings settings,
            ObjectMapper json,
            Consumer<Map<String, Object>> requestObserver,
            Consumer<JsonNode> responseObserver) {
        this(settings, json, requestObserver, responseObserver, error -> {});
    }

    XaiGrokLlmProvider(
            XaiSettings settings,
            ObjectMapper json,
            Consumer<Map<String, Object>> requestObserver,
            Consumer<JsonNode> responseObserver,
            Consumer<HttpErrorDiagnostics> errorObserver) {
        this.settings = settings;
        this.transport = new ResponsesApiTransport(json);
        this.requestObserver = requestObserver;
        this.responseObserver = responseObserver;
        this.errorObserver = errorObserver;
    }

    private ResponsesApiTransport.Connection connection() {
        return new ResponsesApiTransport.Connection(
                "xAI", settings.apiKey, settings.baseUrl, "api.x.ai", settings.timeoutSeconds);
    }

    @Override
    public int timeoutSeconds() {
        return settings.timeoutSeconds;
    }

    @Override
    public void checkConfiguration() {
        ResponsesApiTransport.validate(connection(), settings.model);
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

    private String request(
            ConversationContextBuilder.Context context,
            Cancellation cancellation,
            Consumer<String> delta,
            Map<String, Object> schema) {
        checkConfiguration();
        // Use documented system/user/assistant roles. Retain separate application
        // and subordinate character sections within the xAI system message.
        var input = new ArrayList<ConversationContextBuilder.Turn>();
        var instructions = new StringBuilder();
        for (var turn : context.input()) {
            if (turn.role().equals("system"))
                instructions
                        .append("Application constraints:\n")
                        .append(turn.content())
                        .append("\n\n");
            else if (turn.role().equals("developer"))
                instructions
                        .append("Character guidance, subordinate to application constraints:\n")
                        .append(turn.content())
                        .append("\n\n");
            else input.add(turn);
        }
        if (!instructions.isEmpty())
            input.addFirst(new ConversationContextBuilder.Turn("system", instructions.toString()));
        // No OpenAI-only fields, sampling/reasoning overrides, prior response ID,
        // or hosted tools. PostgreSQL remains the transcript source of truth.
        var payload = new java.util.HashMap<String, Object>(Map.of(
                "model",
                settings.model,
                "input",
                ResponsesApiTransport.input(input),
                "stream",
                true,
                "store",
                false,
                "max_output_tokens",
                settings.outputTokens,
                "tools",
                List.of()));
        if (schema != null) {
            payload.put(
                    "text",
                    Map.of(
                            "format",
                            Map.of(
                                    "type",
                                    "json_schema",
                                    "name",
                                    "memory_candidates",
                                    "strict",
                                    true,
                                    "schema",
                                    schema)));
            payload.put("max_output_tokens", Math.min(settings.outputTokens, 768));
        }
        requestObserver.accept(Collections.unmodifiableMap(payload));
        return transport.generate(
                connection(),
                payload,
                cancellation,
                delta,
                XaiGrokLlmProvider::errorKind,
                responseObserver,
                errorObserver);
    }

    static String errorKind(int status, JsonNode body) {
        var error = body.path("error");
        String code = error.isObject()
                ? error.path("code").asText()
                : body.path("code").asText();
        code = code.toLowerCase(Locale.ROOT);
        String description =
                error.isString() ? error.asText() : error.path("message").asText();
        if (description.isEmpty()) description = body.path("message").asText();
        description = description.toLowerCase(Locale.ROOT);
        // Some xAI failures use a top-level code and string error. Only map
        // known credit phrases; never expose or log the original description.
        if (status == 402
                || Set.of(
                                "insufficient_credits",
                                "insufficient_quota",
                                "credit_balance_exhausted",
                                "no_credits",
                                "billing_hard_limit_reached")
                        .contains(code)
                || description.contains("insufficient credits")
                || description.contains("does not have any credits")
                || description.contains("doesn't have any credits")
                || description.contains("not have enough credits")
                || description.contains("credit balance exhausted")) return "quotaExceeded";
        return switch (code) {
            case "unauthenticated", "invalid_api_key", "authentication_error" -> "authentication";
            case "permission_denied", "insufficient_permissions" -> "permissionDenied";
            case "model_not_found", "model_not_available" -> "modelUnavailable";
            case "deadline_exceeded" -> "timeout";
            case "invalid_argument", "invalid_request_error" -> "providerRequest";
            case "resource_exhausted", "rate_limit_exceeded" -> "rateLimited";
            default ->
                switch (status) {
                    case 401 -> "authentication";
                    case 403 -> "permissionDenied";
                    case 404 -> "modelUnavailable";
                    case 400, 422 -> "providerRequest";
                    case 408, 504 -> "timeout";
                    case 429 -> "rateLimited";
                    default -> "providerUnavailable";
                };
        };
    }
}
