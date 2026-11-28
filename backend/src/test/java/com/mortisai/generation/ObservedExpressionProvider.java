package com.mortisai.generation;

import java.math.BigDecimal;
import java.util.*;
import java.util.function.Consumer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Evaluation-only observer. Never logs credentials, reasoning bodies, or arbitrary response fields. */
public final class ObservedExpressionProvider implements LlmProvider {
    private final JsonMapper json = JsonMapper.builder().build();
    private final XaiGrokLlmProvider delegate;
    private final boolean fixtureEndpoint;
    private final boolean officialEndpoint;
    private ConversationContextBuilder.Context expected;
    private final Map<String, Object> report = Collections.synchronizedMap(new LinkedHashMap<>());

    public enum Checkpoint {
        PROVIDER_DISPATCH_INITIATED,
        COMPLETED_RESPONSE_OBSERVED,
        USAGE_COST_CAPTURED
    }

    private Consumer<Checkpoint> checkpoints = checkpoint -> {};
    private String expectedRequestSha256;

    public void expectedRequestSha256(String expected) {
        expectedRequestSha256 = Objects.requireNonNull(expected);
    }

    private boolean completed;
    private boolean used;
    private Map<String, Boolean> optionalUsagePresence = Map.of();

    private enum UsageLocation {
        USAGE,
        INPUT_TOKENS,
        OUTPUT_TOKENS,
        TOTAL_TOKENS,
        INPUT_TOKENS_DETAILS,
        CACHED_TOKENS,
        OUTPUT_TOKENS_DETAILS,
        REASONING_TOKENS,
        CONTEXT_DETAILS,
        CONTEXT_INPUT_TOKENS,
        CONTEXT_OUTPUT_TOKENS,
        COST_IN_USD_TICKS,
        COST_IN_NANO_USD,
        NUM_SOURCES_USED,
        NUM_SERVER_SIDE_TOOLS_USED,
        SERVER_SIDE_TOOL_USAGE_DETAILS
    }

    private enum UsageReason {
        MISSING_OBJECT,
        INVALID_OBJECT_TYPE,
        UNKNOWN_FIELDS,
        MISSING_NUMBER,
        INVALID_NUMBER_TYPE,
        NEGATIVE_NUMBER,
        NUMBER_OVERFLOW,
        INCONSISTENT_TOTAL,
        INCONSISTENT_REASONING,
        VISIBLE_OUTPUT_LIMIT,
        INCONSISTENT_CACHE,
        COST_DISAGREEMENT,
        UNEXPECTED_TOOL_USAGE
    }

    private static final Set<String> TOOL_COUNTERS = Set.of(
            "code_interpreter_calls",
            "document_search_calls",
            "file_search_calls",
            "image_generation_calls",
            "mcp_calls",
            "web_search_calls",
            "x_posts_fetched",
            "x_search_calls",
            "x_users_fetched");

    public ObservedExpressionProvider(XaiSettings settings) {
        if (!settings.model.equals("grok-4.7") || settings.outputTokens != 1024 || settings.timeoutSeconds != 120)
            throw new IllegalArgumentException("Unexpected evaluation configuration");
        var uri = java.net.URI.create(settings.baseUrl);
        fixtureEndpoint = "http".equals(uri.getScheme())
                && "127.0.0.1".equals(uri.getHost())
                && settings.apiKey.equals("fixture-only");
        officialEndpoint = settings.baseUrl.equals("https://api.x.ai/v1");
        delegate = new XaiGrokLlmProvider(settings, json, this::request, this::response, this::httpError);
    }

    @Override
    public int timeoutSeconds() {
        return delegate.timeoutSeconds();
    }

    @Override
    public void checkConfiguration() {
        delegate.checkConfiguration();
    }

    public Map<String, Object> report() {
        synchronized (report) {
            return Collections.unmodifiableMap(new LinkedHashMap<>(report));
        }
    }

    public void checkpoints(Consumer<Checkpoint> observer) {
        checkpoints = Objects.requireNonNull(observer);
    }

    public boolean isFixtureEndpoint() {
        return fixtureEndpoint;
    }

    public boolean isOfficialEndpoint() {
        return officialEndpoint;
    }

    private void httpError(HttpErrorDiagnostics error) {
        report.put("httpError", error.fields());
    }

    @Override
    public synchronized String generate(
            ConversationContextBuilder.Context context, Cancellation cancellation, Consumer<String> delta) {
        // Reset per request, never retain a prior completion's usage after a failure.
        report.clear();
        completed = false;
        used = false;
        optionalUsagePresence = Map.of();
        expected = context;
        String text = delegate.generate(context, cancellation, delta);
        require(used && completed, "missing_completed_report");
        return text;
    }

    private void require(boolean condition, String category) {
        if (!condition) {
            report.put("stopReason", category);
            throw new IllegalStateException("Evaluation stopped: " + category);
        }
    }

    private void request(Map<String, Object> payload) {
        require(!used, "duplicate_dispatch");
        used = true;
        var request = json.valueToTree(payload);
        require(
                payload.keySet().equals(Set.of("model", "input", "stream", "store", "max_output_tokens", "tools")),
                "request_fields_changed");
        require(
                request.path("model").asText().equals("grok-4.7")
                        && request.path("max_output_tokens").isIntegralNumber()
                        && request.path("max_output_tokens").canConvertToInt()
                        && request.path("max_output_tokens").asInt() == 1024
                        && request.path("stream").isBoolean()
                        && request.path("stream").asBoolean()
                        && request.path("store").isBoolean()
                        && !request.path("store").asBoolean()
                        && request.path("tools").isArray()
                        && request.path("tools").isEmpty(),
                "request_configuration_changed");
        var input = new ArrayList<ConversationContextBuilder.Turn>();
        var system = new StringBuilder();
        for (var turn : expected.input()) {
            if (turn.role().equals("system"))
                system.append("Application constraints:\n")
                        .append(turn.content())
                        .append("\n\n");
            else if (turn.role().equals("developer"))
                system.append("Character guidance, subordinate to application constraints:\n")
                        .append(turn.content())
                        .append("\n\n");
            else input.add(turn);
        }
        input.addFirst(new ConversationContextBuilder.Turn("system", system.toString()));
        require(request.path("input").equals(json.valueToTree(input)), "request_context_changed");
        if (expectedRequestSha256 != null)
            require(
                    ExpressionEvaluationPlan.fingerprint(request).equals(expectedRequestSha256),
                    "request_fingerprint_changed");
        report.put("request", request); // Approved synthetic context only, no authorization headers.
        // Local intent only: the transport has not yet proved receipt by any server.
        checkpoints.accept(Checkpoint.PROVIDER_DISPATCH_INITIATED);
    }

    private void response(JsonNode event) {
        String type = event.path("type").asText();
        if (type.equals("response.output_item.added")) {
            String item = event.path("item").path("type").asText();
            require(Set.of("reasoning", "message").contains(item), "unexpected_output_item");
        }
        if (!Set.of("response.created", "response.in_progress", "response.completed")
                .contains(type)) return;
        var response = event.path("response");
        if (response.has("model")) {
            String model = response.path("model").asText();
            report.put(
                    "responseModel", model.matches("grok-[A-Za-z0-9_.-]{1,115}") ? model : "withheld-unexpected-value");
        }
        // Capture available numeric cost fields even when a later model/config check fails.
        if (type.equals("response.completed")) {
            report.put("completedResponseSeen", true);
            checkpoints.accept(Checkpoint.COMPLETED_RESPONSE_OBSERVED);
            captureUsage(response.path("usage"));
            checkpoints.accept(Checkpoint.USAGE_COST_CAPTURED);
        }
        require(
                response.path("model").isString()
                        && response.path("model").asText().equals("grok-4.7"),
                "unexpected_response_model");
        require(
                response.path("max_output_tokens").isIntegralNumber()
                        && response.path("max_output_tokens").canConvertToInt()
                        && response.path("max_output_tokens").asInt() == 1024,
                "unexpected_output_cap");
        require(
                response.path("store").isBoolean()
                        && !response.path("store").asBoolean()
                        && response.path("tools").isArray()
                        && response.path("tools").isEmpty(),
                "unexpected_response_configuration");
        if (response.has("background"))
            require(
                    response.path("background").isBoolean()
                            && !response.path("background").asBoolean(),
                    "unexpected_background_execution");
        if (response.has("service_tier"))
            require(response.path("service_tier").asText().equals("default"), "unexpected_service_tier");
        if (response.has("previous_response_id"))
            require(response.path("previous_response_id").isNull(), "unexpected_continuation");
        if (type.equals("response.completed")) {
            require(response.path("status").asText().equals("completed"), "unexpected_completion_status");
            validateUsage(response.path("usage"));
            completed = true;
        }
    }

    private void captureUsage(JsonNode usage) {
        var numbers = new LinkedHashMap<String, Object>();
        for (String key : List.of(
                "input_tokens",
                "output_tokens",
                "total_tokens",
                "cost_in_usd_ticks",
                "num_sources_used",
                "num_server_side_tools_used")) {
            var value = usage.path(key);
            if (value.isIntegralNumber() && value.bigIntegerValue().signum() >= 0)
                numbers.put(key, value.bigIntegerValue());
        }
        for (String key : List.of("input_tokens_details", "output_tokens_details")) {
            var details = new LinkedHashMap<String, Object>();
            for (String field : List.of("cached_tokens", "reasoning_tokens")) {
                var value = usage.path(key).path(field);
                if (value.isIntegralNumber() && value.bigIntegerValue().signum() >= 0)
                    details.put(field, value.bigIntegerValue());
            }
            if (!details.isEmpty()) numbers.put(key, details);
        }
        report.put("usage", numbers);
        var ticks = usage.path("cost_in_usd_ticks");
        if (ticks.isIntegralNumber() && ticks.bigIntegerValue().signum() >= 0)
            report.put("reportedCostUsd", new BigDecimal(ticks.bigIntegerValue(), 10));
    }

    private void usageRequire(boolean condition, UsageLocation location, UsageReason reason, String category) {
        if (!condition) {
            report.put(
                    "usageFailure",
                    Map.of(
                            "location",
                            location.name(),
                            "reason",
                            reason.name(),
                            "optionalFieldsPresent",
                            optionalUsagePresence));
            require(false, category);
        }
    }

    private void integer(JsonNode value, UsageLocation location, String category) {
        usageRequire(!value.isMissingNode() && !value.isNull(), location, UsageReason.MISSING_NUMBER, category);
        usageRequire(value.isIntegralNumber(), location, UsageReason.INVALID_NUMBER_TYPE, category);
        usageRequire(value.bigIntegerValue().signum() >= 0, location, UsageReason.NEGATIVE_NUMBER, category);
    }

    private long number(JsonNode value, UsageLocation location) {
        integer(value, location, "invalid_usage_number");
        usageRequire(value.canConvertToLong(), location, UsageReason.NUMBER_OVERFLOW, "invalid_usage_number");
        return value.longValue();
    }

    private void fields(JsonNode node, Set<String> allowed, UsageLocation location) {
        usageRequire(
                !node.isMissingNode() && !node.isNull(), location, UsageReason.MISSING_OBJECT, "missing_usage_object");
        usageRequire(node.isObject(), location, UsageReason.INVALID_OBJECT_TYPE, "missing_usage_object");
        usageRequire(
                node.properties().stream().allMatch(entry -> allowed.contains(entry.getKey())),
                location,
                UsageReason.UNKNOWN_FIELDS,
                "unexpected_usage_fields");
    }

    private void validateUsage(JsonNode usage) {
        // Presence only: never persist raw optional objects, unknown keys, or unknown values.
        optionalUsagePresence = Map.of(
                "context_details",
                usage.has("context_details"),
                "cost_in_nano_usd",
                usage.has("cost_in_nano_usd"),
                "server_side_tool_usage_details",
                usage.has("server_side_tool_usage_details"));
        fields(
                usage,
                Set.of(
                        "input_tokens",
                        "output_tokens",
                        "total_tokens",
                        "input_tokens_details",
                        "output_tokens_details",
                        "cost_in_usd_ticks",
                        "num_sources_used",
                        "num_server_side_tools_used",
                        "context_details",
                        "cost_in_nano_usd",
                        "server_side_tool_usage_details"),
                UsageLocation.USAGE);
        long input = number(usage.path("input_tokens"), UsageLocation.INPUT_TOKENS),
                output = number(usage.path("output_tokens"), UsageLocation.OUTPUT_TOKENS),
                total = number(usage.path("total_tokens"), UsageLocation.TOTAL_TOKENS);
        fields(usage.path("output_tokens_details"), Set.of("reasoning_tokens"), UsageLocation.OUTPUT_TOKENS_DETAILS);
        long reasoning =
                number(usage.path("output_tokens_details").path("reasoning_tokens"), UsageLocation.REASONING_TOKENS);
        usageRequire(
                input <= Long.MAX_VALUE - output && total == input + output,
                UsageLocation.TOTAL_TOKENS,
                UsageReason.INCONSISTENT_TOTAL,
                "inconsistent_usage_totals");
        usageRequire(
                reasoning <= output,
                UsageLocation.REASONING_TOKENS,
                UsageReason.INCONSISTENT_REASONING,
                "inconsistent_reasoning_or_visible_tokens");
        usageRequire(
                output - reasoning <= 1024,
                UsageLocation.OUTPUT_TOKENS,
                UsageReason.VISIBLE_OUTPUT_LIMIT,
                "inconsistent_reasoning_or_visible_tokens");
        if (usage.has("input_tokens_details")) {
            fields(usage.path("input_tokens_details"), Set.of("cached_tokens"), UsageLocation.INPUT_TOKENS_DETAILS);
            usageRequire(
                    number(usage.path("input_tokens_details").path("cached_tokens"), UsageLocation.CACHED_TOKENS)
                            <= input,
                    UsageLocation.CACHED_TOKENS,
                    UsageReason.INCONSISTENT_CACHE,
                    "inconsistent_cached_tokens");
        }
        var cost = usage.path("cost_in_usd_ticks");
        integer(cost, UsageLocation.COST_IN_USD_TICKS, "missing_or_invalid_reported_cost");
        if (usage.has("cost_in_nano_usd") && !usage.path("cost_in_nano_usd").isNull()) {
            var nano = usage.path("cost_in_nano_usd");
            integer(nano, UsageLocation.COST_IN_NANO_USD, "invalid_nano_cost");
            // 1 nano-USD = 10 ticks. Rounding is undocumented: accept exact agreement only.
            usageRequire(
                    nano.bigIntegerValue().multiply(java.math.BigInteger.TEN).equals(cost.bigIntegerValue()),
                    UsageLocation.COST_IN_NANO_USD,
                    UsageReason.COST_DISAGREEMENT,
                    "inconsistent_reported_cost");
        }
        if (usage.has("context_details")) {
            var context = usage.path("context_details");
            fields(context, Set.of("input_tokens", "output_tokens"), UsageLocation.CONTEXT_DETAILS);
            // Latest-context counters are supplemental, not aggregate billable totals.
            number(context.path("input_tokens"), UsageLocation.CONTEXT_INPUT_TOKENS);
            number(context.path("output_tokens"), UsageLocation.CONTEXT_OUTPUT_TOKENS);
        }
        for (String key : List.of("num_sources_used", "num_server_side_tools_used")) {
            var location = key.equals("num_sources_used")
                    ? UsageLocation.NUM_SOURCES_USED
                    : UsageLocation.NUM_SERVER_SIDE_TOOLS_USED;
            if (usage.has(key))
                usageRequire(
                        number(usage.path(key), location) == 0,
                        location,
                        UsageReason.UNEXPECTED_TOOL_USAGE,
                        "unexpected_billable_tools");
        }
        if (usage.has("server_side_tool_usage_details")) {
            var tools = usage.path("server_side_tool_usage_details");
            fields(tools, TOOL_COUNTERS, UsageLocation.SERVER_SIDE_TOOL_USAGE_DETAILS);
            for (String key : TOOL_COUNTERS)
                usageRequire(
                        number(tools.path(key), UsageLocation.SERVER_SIDE_TOOL_USAGE_DETAILS) == 0,
                        UsageLocation.SERVER_SIDE_TOOL_USAGE_DETAILS,
                        UsageReason.UNEXPECTED_TOOL_USAGE,
                        "unexpected_billable_tools");
        }
    }
}
