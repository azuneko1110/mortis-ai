package com.mortisai.generation;

import java.net.http.HttpHeaders;
import java.util.*;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;

/** Closed vocabulary for optional diagnostics. Never carries a body, message, or request content. */
record HttpErrorDiagnostics(
        int httpStatus, String providerCode, String rejectedParameter, String requestId, String category) {
    private static final Set<String> CODES = Set.of(
            "unauthenticated",
            "invalid_api_key",
            "authentication_error",
            "permission_denied",
            "insufficient_permissions",
            "model_not_found",
            "model_not_available",
            "deadline_exceeded",
            "invalid_argument",
            "invalid_request_error",
            "resource_exhausted",
            "rate_limit_exceeded",
            "insufficient_credits",
            "insufficient_quota",
            "credit_balance_exhausted",
            "no_credits",
            "billing_hard_limit_reached");
    private static final Set<String> PARAMETERS = Set.of(
            "model",
            "input",
            "stream",
            "store",
            "max_output_tokens",
            "tools",
            "text",
            "text.format",
            "text.format.type",
            "text.format.name",
            "text.format.strict",
            "text.format.schema");
    private static final Set<String> CATEGORIES = Set.of(
            "authentication",
            "permissionDenied",
            "modelUnavailable",
            "timeout",
            "providerRequest",
            "rateLimited",
            "quotaExceeded",
            "providerUnavailable",
            "unexpected");
    private static final Pattern INPUT_PARAMETER = Pattern.compile("input\\[(0|[1-9][0-9]{0,2})]\\.(role|content)");
    // Deliberately narrower than arbitrary opaque strings: unknown identifier formats are omitted.
    private static final Pattern REQUEST_ID = Pattern.compile(
            "(?:req_)?(?:[0-9a-fA-F]{32}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})");

    static HttpErrorDiagnostics sanitize(int status, JsonNode body, HttpHeaders headers, String category) {
        var error = body.path("error").isObject() ? body.path("error") : body;
        String code = string(error.path("code")).toLowerCase(Locale.ROOT);
        String parameter = string(error.path("param"));
        var ids = headers.allValues("x-request-id");
        String id = ids.size() == 1 ? ids.getFirst() : "";
        return new HttpErrorDiagnostics(
                status,
                CODES.contains(code) ? code : null,
                PARAMETERS.contains(parameter)
                                || INPUT_PARAMETER.matcher(parameter).matches()
                        ? parameter
                        : null,
                REQUEST_ID.matcher(id).matches() ? id : null,
                CATEGORIES.contains(category) ? category : "unexpected");
    }

    private static String string(JsonNode value) {
        return value.isString() ? value.asText() : "";
    }

    Map<String, Object> fields() {
        var fields = new LinkedHashMap<String, Object>();
        fields.put("httpStatus", httpStatus);
        fields.put("category", category);
        if (providerCode != null) fields.put("providerCode", providerCode);
        if (rejectedParameter != null) fields.put("rejectedParameter", rejectedParameter);
        if (requestId != null) fields.put("requestId", requestId);
        return Collections.unmodifiableMap(fields);
    }
}
