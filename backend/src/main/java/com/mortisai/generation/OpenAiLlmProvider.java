package com.mortisai.generation;

import java.util.Map;
import java.util.function.Consumer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

public class OpenAiLlmProvider implements LlmProvider {
    private final LlmSettings settings;
    private final ResponsesApiTransport transport;

    public OpenAiLlmProvider(LlmSettings settings, ObjectMapper json) {
        this.settings = settings;
        this.transport = new ResponsesApiTransport(json);
    }

    private ResponsesApiTransport.Connection connection() {
        return new ResponsesApiTransport.Connection(
                "OpenAI", settings.apiKey, settings.baseUrl, "api.openai.com", settings.timeoutSeconds);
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
        var payload = new java.util.HashMap<String, Object>(Map.of(
                "model",
                settings.model,
                "input",
                ResponsesApiTransport.input(context.input()),
                "stream",
                true,
                "store",
                false,
                "max_output_tokens",
                settings.outputTokens));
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
        return transport.generate(connection(), payload, cancellation, delta, OpenAiLlmProvider::errorKind);
    }

    private static String errorKind(int status, JsonNode body) {
        String code = body.path("error").path("code").asText();
        if (code.isEmpty()) code = body.path("code").asText();
        return classifyError(status, code);
    }

    static String classifyError(int status, String code) {
        return switch (code) {
            case "insufficient_quota", "credit_balance_exhausted", "billing_hard_limit_reached" -> "quotaExceeded";
            case "invalid_api_key", "authentication_error" -> "authentication";
            case "model_not_found" -> "modelUnavailable";
            case "insufficient_permissions", "permission_denied", "unsupported_country_region_territory" ->
                "permissionDenied";
            case "rate_limit_exceeded", "rate_limit_error" -> "rateLimited";
            case "invalid_request_error", "unsupported_parameter", "invalid_parameter" -> "providerRequest";
            default ->
                switch (status) {
                    case 401 -> "authentication";
                    case 403 -> "permissionDenied";
                    case 404 -> "modelUnavailable";
                    case 400, 422 -> "providerRequest";
                    case 429 -> "rateLimited";
                    case 408, 504 -> "timeout";
                    default -> "providerUnavailable";
                };
        };
    }
}
