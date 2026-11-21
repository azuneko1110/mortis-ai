package com.mortisai.generation;

import java.math.BigDecimal;
import java.util.*;
import java.util.function.Consumer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Evaluation-only observer. Never logs credentials, reasoning bodies, or arbitrary response fields. */
public final class ObservedExpressionProvider implements LlmProvider {
    private final JsonMapper json=JsonMapper.builder().build();
    private final XaiGrokLlmProvider delegate;
    private final boolean fixtureEndpoint;
    private final boolean officialEndpoint;
    private ConversationContextBuilder.Context expected;
    private final Map<String,Object> report=new LinkedHashMap<>();
    private boolean completed;
    private boolean used;

    public ObservedExpressionProvider(XaiSettings settings) {
        if (!settings.model.equals("grok-4.7") || settings.outputTokens!=1024 || settings.timeoutSeconds!=120)
            throw new IllegalArgumentException("Unexpected evaluation configuration");
        var uri=java.net.URI.create(settings.baseUrl);
        fixtureEndpoint="http".equals(uri.getScheme()) && "127.0.0.1".equals(uri.getHost()) && settings.apiKey.equals("fixture-only");
        officialEndpoint=settings.baseUrl.equals("https://api.x.ai/v1");
        delegate=new XaiGrokLlmProvider(settings,json,this::request,this::response,this::httpError);
    }
    @Override public int timeoutSeconds(){return delegate.timeoutSeconds();}
    @Override public void checkConfiguration(){delegate.checkConfiguration();}
    public Map<String,Object> report(){return Collections.unmodifiableMap(new LinkedHashMap<>(report));}
    public boolean isFixtureEndpoint(){return fixtureEndpoint;}
    public boolean isOfficialEndpoint(){return officialEndpoint;}
    private void httpError(HttpErrorDiagnostics error) { report.put("httpError",error.fields()); }
    @Override public synchronized String generate(ConversationContextBuilder.Context context,Cancellation cancellation,Consumer<String> delta) {
        // Reset per request, never retain a prior completion's usage after a failure.
        report.clear();completed=false;used=false;expected=context;
        String text=delegate.generate(context,cancellation,delta);
        require(used && completed,"missing_completed_report");
        return text;
    }
    private void require(boolean condition,String category) {
        if(!condition){report.put("stopReason",category);throw new IllegalStateException("Evaluation stopped: "+category);}
    }
    private void request(Map<String,Object> payload) {
        require(!used,"duplicate_dispatch");used=true;
        var request=json.valueToTree(payload);
        require(payload.keySet().equals(Set.of("model","input","stream","store","max_output_tokens","tools")),"request_fields_changed");
        require(request.path("model").asText().equals("grok-4.7")
                && request.path("max_output_tokens").isIntegralNumber() && request.path("max_output_tokens").canConvertToInt() && request.path("max_output_tokens").asInt()==1024
                && request.path("stream").isBoolean() && request.path("stream").asBoolean()
                && request.path("store").isBoolean() && !request.path("store").asBoolean()
                && request.path("tools").isArray() && request.path("tools").isEmpty(),"request_configuration_changed");
        var input=new ArrayList<ConversationContextBuilder.Turn>();
        var system=new StringBuilder();
        for(var turn:expected.input()) {
            if(turn.role().equals("system"))system.append("Application constraints:\n").append(turn.content()).append("\n\n");
            else if(turn.role().equals("developer"))system.append("Character guidance, subordinate to application constraints:\n").append(turn.content()).append("\n\n");
            else input.add(turn);
        }
        input.addFirst(new ConversationContextBuilder.Turn("system",system.toString()));
        require(request.path("input").equals(json.valueToTree(input)),"request_context_changed");
        report.put("request",request); // Approved synthetic context only, no authorization headers.
    }
    private void response(JsonNode event) {
        String type=event.path("type").asText();
        if(type.equals("response.output_item.added")) {
            String item=event.path("item").path("type").asText();
            require(Set.of("reasoning","message").contains(item),"unexpected_output_item");
        }
        if(!Set.of("response.created","response.in_progress","response.completed").contains(type))return;
        var response=event.path("response");
        if(response.has("model")) {
            String model=response.path("model").asText();
            report.put("responseModel",model.matches("grok-[A-Za-z0-9_.-]{1,115}")?model:"withheld-unexpected-value");
        }
        // Capture available numeric cost fields even when a later model/config check fails.
        if(type.equals("response.completed")){
            report.put("completedResponseSeen",true);
            captureUsage(response.path("usage"));
        }
        require(response.path("model").isString() && response.path("model").asText().equals("grok-4.7"),"unexpected_response_model");
        require(response.path("max_output_tokens").isIntegralNumber() && response.path("max_output_tokens").canConvertToInt() && response.path("max_output_tokens").asInt()==1024,
                "unexpected_output_cap");
        require(response.path("store").isBoolean() && !response.path("store").asBoolean()
                && response.path("tools").isArray() && response.path("tools").isEmpty(),"unexpected_response_configuration");
        if(response.has("background"))require(response.path("background").isBoolean() && !response.path("background").asBoolean(),"unexpected_background_execution");
        if(response.has("service_tier"))require(response.path("service_tier").asText().equals("default"),"unexpected_service_tier");
        if(response.has("previous_response_id"))require(response.path("previous_response_id").isNull(),"unexpected_continuation");
        if(type.equals("response.completed")) {
            require(response.path("status").asText().equals("completed"),"unexpected_completion_status");
            validateUsage(response.path("usage"));
            completed=true;
        }
    }
    private void captureUsage(JsonNode usage) {
        var numbers=new LinkedHashMap<String,Object>();
        for(String key:List.of("input_tokens","output_tokens","total_tokens","cost_in_usd_ticks","num_sources_used","num_server_side_tools_used")) {
            var value=usage.path(key);
            if(value.isIntegralNumber() && value.bigIntegerValue().signum()>=0)numbers.put(key,value.bigIntegerValue());
        }
        for(String key:List.of("input_tokens_details","output_tokens_details")) {
            var details=new LinkedHashMap<String,Object>();
            for(String field:List.of("cached_tokens","reasoning_tokens")) {
                var value=usage.path(key).path(field);
                if(value.isIntegralNumber() && value.bigIntegerValue().signum()>=0)details.put(field,value.bigIntegerValue());
            }
            if(!details.isEmpty())numbers.put(key,details);
        }
        report.put("usage",numbers);
        var ticks=usage.path("cost_in_usd_ticks");
        if(ticks.isIntegralNumber() && ticks.bigIntegerValue().signum()>=0)
            report.put("reportedCostUsd",new BigDecimal(ticks.bigIntegerValue(),10));
    }
    private long number(JsonNode value) {
        require(value.isIntegralNumber() && value.canConvertToLong() && value.longValue()>=0,"invalid_usage_number");
        return value.longValue();
    }
    private void fields(JsonNode node,Set<String> allowed) {
        require(node.isObject(),"missing_usage_object");
        require(node.properties().stream().allMatch(entry->allowed.contains(entry.getKey())),"unexpected_usage_fields");
    }
    private void validateUsage(JsonNode usage) {
        fields(usage,Set.of("input_tokens","output_tokens","total_tokens","input_tokens_details","output_tokens_details",
                "cost_in_usd_ticks","num_sources_used","num_server_side_tools_used"));
        long input=number(usage.path("input_tokens")),output=number(usage.path("output_tokens")),total=number(usage.path("total_tokens"));
        fields(usage.path("output_tokens_details"),Set.of("reasoning_tokens"));
        long reasoning=number(usage.path("output_tokens_details").path("reasoning_tokens"));
        require(input<=Long.MAX_VALUE-output && total==input+output,"inconsistent_usage_totals");
        require(reasoning<=output && output-reasoning<=1024,"inconsistent_reasoning_or_visible_tokens");
        if(usage.has("input_tokens_details")) {
            fields(usage.path("input_tokens_details"),Set.of("cached_tokens"));
            require(number(usage.path("input_tokens_details").path("cached_tokens"))<=input,"inconsistent_cached_tokens");
        }
        var cost=usage.path("cost_in_usd_ticks");
        require(cost.isIntegralNumber() && cost.bigIntegerValue().signum()>=0,"missing_or_invalid_reported_cost");
        for(String key:List.of("num_sources_used","num_server_side_tools_used"))
            if(usage.has(key))require(number(usage.path(key))==0,"unexpected_billable_tools");
    }
}

