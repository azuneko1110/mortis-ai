package com.mortisai.lore;

import com.mortisai.common.exception.InvalidReferenceException;
import java.io.*;
import java.lang.reflect.Type;
import org.springframework.core.MethodParameter;
import org.springframework.http.*;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.web.bind.annotation.ControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.RequestBodyAdviceAdapter;

@ControllerAdvice(assignableTypes = LoreController.class)
public class LoreBodyLimit extends RequestBodyAdviceAdapter {
    private final tools.jackson.databind.ObjectMapper json;

    public LoreBodyLimit(tools.jackson.databind.ObjectMapper json) {
        this.json = json;
    }

    private void validateTypes(byte[] bytes) {
        tools.jackson.databind.JsonNode root;
        try {
            root = json.readTree(bytes);
        } catch (RuntimeException error) {
            throw new InvalidReferenceException("Lore request must be valid JSON.");
        }
        if (root == null || !root.isObject()) throw new InvalidReferenceException("Lore request must be an object.");
        // Reject Jackson scalar coercions without changing other feature contracts.
        for (String field : java.util.List.of("name", "content", "message"))
            if (root.hasNonNull(field) && !root.get(field).isString())
                throw new InvalidReferenceException("Lore text fields must be strings.");
        for (String field : java.util.List.of("priority", "version"))
            if (root.hasNonNull(field) && !root.get(field).isIntegralNumber())
                throw new InvalidReferenceException("Lore priority and version must be integers.");
        if (root.hasNonNull("enabled") && !root.get("enabled").isBoolean())
            throw new InvalidReferenceException("Lore enabled must be a boolean.");
        if (root.hasNonNull("keywords")) {
            var keywords = root.get("keywords");
            if (!keywords.isArray()) throw new InvalidReferenceException("Lore keywords must be an array.");
            for (var keyword : keywords)
                if (!keyword.isString()) throw new InvalidReferenceException("Lore keywords must be strings.");
        }
    }

    public static final int MAX_BYTES = 131072;

    @Override
    public boolean supports(
            MethodParameter parameter, Type target, Class<? extends HttpMessageConverter<?>> converter) {
        return true;
    }

    @Override
    public HttpInputMessage beforeBodyRead(
            HttpInputMessage input,
            MethodParameter parameter,
            Type target,
            Class<? extends HttpMessageConverter<?>> converter)
            throws IOException {
        byte[] bytes = input.getBody().readNBytes(MAX_BYTES + 1);
        if (bytes.length > MAX_BYTES) throw new InvalidReferenceException("Lore request exceeds 128 KiB.");
        validateTypes(bytes);
        return new HttpInputMessage() {
            public HttpHeaders getHeaders() {
                return input.getHeaders();
            }

            public InputStream getBody() {
                return new ByteArrayInputStream(bytes);
            }
        };
    }
}
