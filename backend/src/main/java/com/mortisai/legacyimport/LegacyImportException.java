package com.mortisai.legacyimport;

import java.util.Map;
import org.springframework.http.HttpStatus;

public class LegacyImportException extends RuntimeException {
    private final HttpStatus status;
    private final Map<String, String> errors;

    public LegacyImportException(Map<String, String> errors) {
        this(HttpStatus.BAD_REQUEST, errors);
    }

    public LegacyImportException(HttpStatus status, Map<String, String> errors) {
        super("Legacy import rejected; no records were imported.");
        this.status = status;
        this.errors = Map.copyOf(errors);
    }

    public HttpStatus getStatus() {
        return status;
    }

    public Map<String, String> getErrors() {
        return errors;
    }
}
