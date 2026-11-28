package com.mortisai.generation;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.math.*;
import java.util.*;
import java.util.function.Consumer;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.*;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/** Exercises observer callbacks through a mocked delegate: no HTTP or provider dispatch. */
class ExpressionUsageSchemaTest {
    private final JsonMapper json = JsonMapper.builder().build();
    private static final String SECRET = "SYNTHETIC_SECRET_PROMPT_RESPONSE_DO_NOT_PERSIST";
    private final ConversationContextBuilder.Context context = new ConversationContextBuilder.Context(List.of(
            new ConversationContextBuilder.Turn("system", "Synthetic constraints"),
            new ConversationContextBuilder.Turn("user", "Synthetic user")));

    ObjectNode fixture() {
        try (var input = getClass().getResourceAsStream("/expression/xai-usage-metadata-v1.json")) {
            return (ObjectNode) json.readTree(Objects.requireNonNull(input));
        } catch (java.io.IOException e) {
            throw new AssertionError(e);
        }
    }

    ObjectNode core() {
        return (ObjectNode) fixture().path("core").deepCopy();
    }

    ObjectNode all() {
        var usage = core();
        fixture().path("documentedOptional").properties().forEach(e -> usage.set(e.getKey(), e.getValue()));
        return usage;
    }

    ObjectNode event(JsonNode usage) {
        var event = json.createObjectNode();
        event.put("type", "response.completed");
        var response = event.putObject("response");
        response.put("model", "grok-4.7");
        response.put("status", "completed");
        response.put("max_output_tokens", 1024);
        response.put("store", false);
        response.putArray("tools");
        response.set("usage", usage);
        return event;
    }

    @SuppressWarnings("unchecked")
    void probe(List<? extends JsonNode> usages, Consumer<ObservedExpressionProvider> assertions) {
        var next = new java.util.concurrent.atomic.AtomicInteger();
        try (var delegates = mockConstruction(XaiGrokLlmProvider.class, (delegate, construction) -> {
            var request =
                    (Consumer<Map<String, Object>>) construction.arguments().get(2);
            var response = (Consumer<JsonNode>) construction.arguments().get(3);
            when(delegate.generate(any(), any(), any())).thenAnswer(call -> {
                request.accept(Map.of(
                        "model",
                        "grok-4.7",
                        "max_output_tokens",
                        1024,
                        "stream",
                        true,
                        "store",
                        false,
                        "tools",
                        List.of(),
                        "input",
                        List.of(
                                new ConversationContextBuilder.Turn(
                                        "system", "Application constraints:\nSynthetic constraints\n\n"),
                                context.input().get(1))));
                response.accept(event(usages.get(next.getAndIncrement())));
                return "Synthetic reply";
            });
        })) {
            var provider = new ObservedExpressionProvider(
                    new XaiSettings("fixture-only", "grok-4.7", "http://127.0.0.1:1/v1", 120, 1024));
            assertions.accept(provider);
            assertThat(delegates.constructed()).hasSize(1);
            verify(delegates.constructed().getFirst(), times(next.get())).generate(any(), any(), any());
            verifyNoMoreInteractions(delegates.constructed().getFirst()); // Mock callbacks only, no transport.
        }
    }

    String generate(ObservedExpressionProvider provider) {
        return provider.generate(context, new Cancellation(), part -> {});
    }

    void accepted(JsonNode usage) {
        probe(List.of(usage), provider -> {
            assertThat(generate(provider)).isEqualTo("Synthetic reply");
            assertThat(provider.report()).doesNotContainKeys("stopReason", "usageFailure");
            assertThat((BigDecimal) provider.report().get("reportedCostUsd")).isEqualByComparingTo("0.0047");
            assertThat(json.valueToTree(provider.report().get("usage"))
                            .path("output_tokens_details")
                            .path("reasoning_tokens")
                            .asInt())
                    .isEqualTo(413);
            assertThat(json.valueToTree(provider.report().get("usage")).has("context_details"))
                    .isFalse();
        });
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "core",
                "context_details",
                "cost_in_nano_usd",
                "nanoNull",
                "server_side_tool_usage_details",
                "all"
            })
    void acceptsDocumentedOptionalMetadataWithoutChangingCost(String variation) {
        var usage = core();
        if (variation.equals("all")) usage = all();
        else if (variation.equals("nanoNull")) usage.putNull("cost_in_nano_usd");
        else if (!variation.equals("core"))
            usage.set(variation, fixture().path("documentedOptional").path(variation));
        accepted(usage);
    }

    @Test
    void latestContextIsSupplementalAndNeverAddedToAggregateBilling() {
        var usage = all();
        var details = (ObjectNode) usage.path("context_details");
        details.put("input_tokens", Long.MAX_VALUE);
        details.put("output_tokens", Long.MAX_VALUE);
        accepted(usage); // No undocumented equality/sum relationship is imposed on latest-context counters.
    }

    static Stream<Arguments> invalidCases() {
        return Stream.of(
                Arguments.of("missingUsage", "USAGE", "MISSING_OBJECT"),
                Arguments.of("rootType", "USAGE", "INVALID_OBJECT_TYPE"),
                Arguments.of("unknownRoot", "USAGE", "UNKNOWN_FIELDS"),
                Arguments.of("inputType", "INPUT_TOKENS", "INVALID_NUMBER_TYPE"),
                Arguments.of("inputNegative", "INPUT_TOKENS", "NEGATIVE_NUMBER"),
                Arguments.of("inputOverflow", "INPUT_TOKENS", "NUMBER_OVERFLOW"),
                Arguments.of("inputMissing", "INPUT_TOKENS", "MISSING_NUMBER"),
                Arguments.of("sumOverflow", "TOTAL_TOKENS", "INCONSISTENT_TOTAL"),
                Arguments.of("badTotal", "TOTAL_TOKENS", "INCONSISTENT_TOTAL"),
                Arguments.of("reasoningMissing", "REASONING_TOKENS", "MISSING_NUMBER"),
                Arguments.of("reasoningFractional", "REASONING_TOKENS", "INVALID_NUMBER_TYPE"),
                Arguments.of("reasoningExceeds", "REASONING_TOKENS", "INCONSISTENT_REASONING"),
                Arguments.of("visibleLimit", "OUTPUT_TOKENS", "VISIBLE_OUTPUT_LIMIT"),
                Arguments.of("outputDetailsUnknown", "OUTPUT_TOKENS_DETAILS", "UNKNOWN_FIELDS"),
                Arguments.of("cachedBoolean", "CACHED_TOKENS", "INVALID_NUMBER_TYPE"),
                Arguments.of("cachedExceeds", "CACHED_TOKENS", "INCONSISTENT_CACHE"),
                Arguments.of("cachedMissing", "CACHED_TOKENS", "MISSING_NUMBER"),
                Arguments.of("inputDetailsUnknown", "INPUT_TOKENS_DETAILS", "UNKNOWN_FIELDS"),
                Arguments.of("contextMissing", "CONTEXT_OUTPUT_TOKENS", "MISSING_NUMBER"),
                Arguments.of("contextNegative", "CONTEXT_INPUT_TOKENS", "NEGATIVE_NUMBER"),
                Arguments.of("contextFractional", "CONTEXT_OUTPUT_TOKENS", "INVALID_NUMBER_TYPE"),
                Arguments.of("contextOverflow", "CONTEXT_INPUT_TOKENS", "NUMBER_OVERFLOW"),
                Arguments.of("contextUnknown", "CONTEXT_DETAILS", "UNKNOWN_FIELDS"),
                Arguments.of("contextNull", "CONTEXT_DETAILS", "MISSING_OBJECT"),
                Arguments.of("contextType", "CONTEXT_DETAILS", "INVALID_OBJECT_TYPE"),
                Arguments.of("ticksMissing", "COST_IN_USD_TICKS", "MISSING_NUMBER"),
                Arguments.of("ticksNull", "COST_IN_USD_TICKS", "MISSING_NUMBER"),
                Arguments.of("ticksNegative", "COST_IN_USD_TICKS", "NEGATIVE_NUMBER"),
                Arguments.of("ticksFractional", "COST_IN_USD_TICKS", "INVALID_NUMBER_TYPE"),
                Arguments.of("nanoNegative", "COST_IN_NANO_USD", "NEGATIVE_NUMBER"),
                Arguments.of("nanoFractional", "COST_IN_NANO_USD", "INVALID_NUMBER_TYPE"),
                Arguments.of("nanoString", "COST_IN_NANO_USD", "INVALID_NUMBER_TYPE"),
                Arguments.of("nanoMismatch", "COST_IN_NANO_USD", "COST_DISAGREEMENT"),
                Arguments.of("sourcePositive", "NUM_SOURCES_USED", "UNEXPECTED_TOOL_USAGE"),
                Arguments.of("toolPositive", "NUM_SERVER_SIDE_TOOLS_USED", "UNEXPECTED_TOOL_USAGE"),
                Arguments.of("toolCounterMissing", "SERVER_SIDE_TOOL_USAGE_DETAILS", "MISSING_NUMBER"),
                Arguments.of("toolCounterPositive", "SERVER_SIDE_TOOL_USAGE_DETAILS", "UNEXPECTED_TOOL_USAGE"),
                Arguments.of("toolCounterNegative", "SERVER_SIDE_TOOL_USAGE_DETAILS", "NEGATIVE_NUMBER"),
                Arguments.of("toolCounterFractional", "SERVER_SIDE_TOOL_USAGE_DETAILS", "INVALID_NUMBER_TYPE"),
                Arguments.of("toolCounterOverflow", "SERVER_SIDE_TOOL_USAGE_DETAILS", "NUMBER_OVERFLOW"),
                Arguments.of("toolUnknown", "SERVER_SIDE_TOOL_USAGE_DETAILS", "UNKNOWN_FIELDS"),
                Arguments.of("toolNull", "SERVER_SIDE_TOOL_USAGE_DETAILS", "MISSING_OBJECT"),
                Arguments.of("toolType", "SERVER_SIDE_TOOL_USAGE_DETAILS", "INVALID_OBJECT_TYPE"));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("invalidCases")
    void rejectsMalformedUsageWithClosedRedactedDiagnostics(String variation, String location, String reason) {
        JsonNode usage = all();
        var root = (ObjectNode) usage;
        var input = (ObjectNode) root.path("input_tokens_details");
        var output = (ObjectNode) root.path("output_tokens_details");
        var context = (ObjectNode) root.path("context_details");
        var tools = (ObjectNode) root.path("server_side_tool_usage_details");
        switch (variation) {
            case "missingUsage" -> usage = json.readTree("null");
            case "rootType" -> usage = json.createArrayNode();
            case "unknownRoot" -> root.put(SECRET, SECRET);
            case "inputType" -> root.put("input_tokens", SECRET);
            case "inputNegative" -> root.put("input_tokens", -1);
            case "inputOverflow" -> root.put("input_tokens", new BigInteger("9223372036854775808"));
            case "inputMissing" -> root.remove("input_tokens");
            case "sumOverflow" -> {
                root.put("input_tokens", Long.MAX_VALUE);
                root.put("total_tokens", Long.MAX_VALUE);
            }
            case "badTotal" -> root.put("total_tokens", 2341);
            case "reasoningMissing" -> output.remove("reasoning_tokens");
            case "reasoningFractional" -> output.put("reasoning_tokens", 413.5);
            case "reasoningExceeds" -> output.put("reasoning_tokens", 438);
            case "visibleLimit" -> {
                root.put("output_tokens", 1438);
                root.put("total_tokens", 3341);
            }
            case "outputDetailsUnknown" -> output.put(SECRET, SECRET);
            case "cachedBoolean" -> input.put("cached_tokens", true);
            case "cachedExceeds" -> input.put("cached_tokens", 1904);
            case "cachedMissing" -> input.remove("cached_tokens");
            case "inputDetailsUnknown" -> input.put(SECRET, SECRET);
            case "contextMissing" -> context.remove("output_tokens");
            case "contextNegative" -> context.put("input_tokens", -1);
            case "contextFractional" -> context.put("output_tokens", 1.5);
            case "contextOverflow" -> context.put("input_tokens", new BigInteger("9223372036854775808"));
            case "contextUnknown" -> context.put(SECRET, SECRET);
            case "contextNull" -> root.putNull("context_details");
            case "contextType" -> root.put("context_details", SECRET);
            case "ticksMissing" -> root.remove("cost_in_usd_ticks");
            case "ticksNull" -> root.putNull("cost_in_usd_ticks");
            case "ticksNegative" -> root.put("cost_in_usd_ticks", -1);
            case "ticksFractional" -> root.put("cost_in_usd_ticks", 1.5);
            case "nanoNegative" -> root.put("cost_in_nano_usd", -1);
            case "nanoFractional" -> root.put("cost_in_nano_usd", 1.5);
            case "nanoString" -> root.put("cost_in_nano_usd", SECRET);
            case "nanoMismatch" -> root.put("cost_in_nano_usd", 4700001);
            case "sourcePositive" -> root.put("num_sources_used", 1);
            case "toolPositive" -> root.put("num_server_side_tools_used", 1);
            case "toolCounterMissing" -> tools.remove("code_interpreter_calls");
            case "toolCounterPositive" -> tools.put("mcp_calls", 1);
            case "toolCounterNegative" -> tools.put("web_search_calls", -1);
            case "toolCounterFractional" -> tools.put("file_search_calls", 1.5);
            case "toolCounterOverflow" -> tools.put("x_posts_fetched", new BigInteger("9223372036854775808"));
            case "toolUnknown" -> tools.put(SECRET, SECRET);
            case "toolNull" -> root.putNull("server_side_tool_usage_details");
            case "toolType" -> root.put("server_side_tool_usage_details", SECRET);
            default -> throw new AssertionError();
        }
        var rejected = usage;
        probe(List.of(rejected), provider -> {
            assertThatThrownBy(() -> generate(provider)).isInstanceOf(IllegalStateException.class);
            var diagnostic = json.valueToTree(provider.report().get("usageFailure"));
            assertThat(diagnostic.properties())
                    .extracting(Map.Entry::getKey)
                    .containsExactlyInAnyOrder("location", "reason", "optionalFieldsPresent");
            assertThat(diagnostic.path("location").asText()).isEqualTo(location);
            assertThat(diagnostic.path("reason").asText()).isEqualTo(reason);
            assertThat(diagnostic.path("optionalFieldsPresent").properties())
                    .extracting(Map.Entry::getKey)
                    .containsExactlyInAnyOrder("context_details", "cost_in_nano_usd", "server_side_tool_usage_details");
            diagnostic
                    .path("optionalFieldsPresent")
                    .properties()
                    .forEach(entry -> assertThat(entry.getValue().isBoolean()).isTrue());
            assertThat(json.writeValueAsString(provider.report())).doesNotContain(SECRET);
            assertThat(provider.report()).containsEntry("completedResponseSeen", true);
        });
    }

    @Test
    void presenceIsRecordedEvenForNullAndBeforeAnUnknownFieldRejection() {
        var usage = core();
        usage.putNull("cost_in_nano_usd");
        usage.put(SECRET, SECRET);
        probe(List.of(usage), provider -> {
            assertThatThrownBy(() -> generate(provider)).isInstanceOf(IllegalStateException.class);
            var flags = json.valueToTree(provider.report().get("usageFailure")).path("optionalFieldsPresent");
            assertThat(flags.path("cost_in_nano_usd").asBoolean()).isTrue();
            assertThat(flags.path("context_details").asBoolean()).isFalse();
            assertThat(flags.path("server_side_tool_usage_details").asBoolean()).isFalse();
        });
    }

    @Test
    void diagnosticsAreResetBetweenRequests() {
        var invalid = all();
        invalid.put(SECRET, SECRET);
        probe(List.of(invalid, core()), provider -> {
            assertThatThrownBy(() -> generate(provider)).isInstanceOf(IllegalStateException.class);
            assertThat(provider.report()).containsKey("usageFailure");
            assertThat(generate(provider)).isEqualTo("Synthetic reply");
            assertThat(provider.report()).doesNotContainKeys("usageFailure", "stopReason");
        });
    }

    @Test
    void costConversionUsesArbitraryPrecisionWithoutOverflowOrNanoFallback() {
        var usage = all();
        var nano = new BigInteger("9223372036854775808");
        usage.put("cost_in_nano_usd", nano);
        usage.put("cost_in_usd_ticks", nano.multiply(BigInteger.TEN));
        probe(List.of(usage), provider -> {
            assertThat(generate(provider)).isEqualTo("Synthetic reply");
            assertThat((BigDecimal) provider.report().get("reportedCostUsd"))
                    .isEqualByComparingTo(new BigDecimal(nano, 9));
        });
    }
}
