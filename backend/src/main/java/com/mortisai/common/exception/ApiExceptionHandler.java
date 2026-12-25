package com.mortisai.common.exception;

import com.mortisai.generation.GenerationCapacityExceeded;
import com.mortisai.generation.GenerationFailure;
import com.mortisai.legacyimport.LegacyImportException;
import java.net.URI;
import java.util.Map;
import java.util.TreeMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.TypeMismatchException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.TransientDataAccessException;
import org.springframework.http.*;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.ServletWebRequest;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

@RestControllerAdvice
public class ApiExceptionHandler extends ResponseEntityExceptionHandler {
    private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);

    @Override
    protected ResponseEntity<Object> handleMethodArgumentNotValid(
            MethodArgumentNotValidException ex, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        Map<String, String> errors = new TreeMap<>();
        ex.getBindingResult()
                .getFieldErrors()
                .forEach(error -> errors.putIfAbsent(error.getField(), error.getDefaultMessage()));
        var body = detail(HttpStatus.BAD_REQUEST, "validation_failed", "One or more fields are invalid.", request);
        body.setProperty("errors", errors);
        return ResponseEntity.badRequest().body(body);
    }

    @Override
    protected ResponseEntity<Object> handleHttpMessageNotReadable(
            HttpMessageNotReadableException ex, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        return problem(
                HttpStatus.BAD_REQUEST,
                "invalid_request",
                "Request body must be valid JSON with supported fields and values.",
                request);
    }

    @Override
    protected ResponseEntity<Object> handleTypeMismatch(
            TypeMismatchException ex, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        return problem(HttpStatus.BAD_REQUEST, "invalid_parameter", "A path or query parameter is invalid.", request);
    }

    @Override
    protected ResponseEntity<Object> handleExceptionInternal(
            Exception ex, Object body, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        var response = detail(status, "http_error", "The request could not be processed.", request);
        return new ResponseEntity<>(response, headers, status);
    }

    @ExceptionHandler(com.mortisai.portrait.PortraitStorageException.class)
    ResponseEntity<Object> portraitStorage(com.mortisai.portrait.PortraitStorageException ex, WebRequest request) {
        return problem(
                HttpStatus.SERVICE_UNAVAILABLE,
                "portrait_storage_unavailable",
                "Portrait storage is unavailable.",
                request);
    }

    @ExceptionHandler(com.mortisai.chatimage.ChatImageStorageException.class)
    ResponseEntity<Object> chatImageStorage(com.mortisai.chatimage.ChatImageStorageException ex, WebRequest request) {
        return problem(
                HttpStatus.SERVICE_UNAVAILABLE,
                "chat_image_storage_unavailable",
                "Chat image storage is unavailable.",
                request);
    }

    @ExceptionHandler(com.mortisai.chatimage.ChatImagesDisabled.class)
    ResponseEntity<Object> chatImagesDisabled(com.mortisai.chatimage.ChatImagesDisabled ex, WebRequest request) {
        return problem(HttpStatus.CONFLICT, "chat_images_disabled", ex.getMessage(), request);
    }

    @ExceptionHandler(com.mortisai.gallery.GalleryFull.class)
    ResponseEntity<Object> galleryFull(com.mortisai.gallery.GalleryFull ex, WebRequest request) {
        return problem(HttpStatus.CONFLICT, "gallery_full", ex.getMessage(), request);
    }

    @Override
    protected ResponseEntity<Object> handleMaxUploadSizeExceededException(
            org.springframework.web.multipart.MaxUploadSizeExceededException ex,
            HttpHeaders headers,
            HttpStatusCode status,
            WebRequest request) {
        return problem(
                HttpStatus.PAYLOAD_TOO_LARGE, "portrait_too_large", "Portrait upload exceeds the size limit.", request);
    }

    @ExceptionHandler(com.mortisai.character.CharacterConflict.class)
    ResponseEntity<Object> characterConflict(com.mortisai.character.CharacterConflict ex, WebRequest request) {
        return problem(HttpStatus.CONFLICT, "character_conflict", ex.getMessage(), request);
    }

    @ExceptionHandler(com.mortisai.lore.LoreConflict.class)
    ResponseEntity<Object> loreConflict(com.mortisai.lore.LoreConflict ex, WebRequest request) {
        return problem(HttpStatus.CONFLICT, "lore_conflict", ex.getMessage(), request);
    }

    @ExceptionHandler(com.mortisai.characterstate.StateConflict.class)
    ResponseEntity<Object> stateConflict(com.mortisai.characterstate.StateConflict ex, WebRequest request) {
        return problem(HttpStatus.CONFLICT, "state_conflict", ex.getMessage(), request);
    }

    @ExceptionHandler(com.mortisai.summary.SummaryConflict.class)
    ResponseEntity<Object> summaryConflict(com.mortisai.summary.SummaryConflict ex, WebRequest request) {
        return problem(HttpStatus.CONFLICT, "summary_conflict", ex.getMessage(), request);
    }

    @ExceptionHandler(GenerationCapacityExceeded.class)
    ResponseEntity<Object> generationCapacity(GenerationCapacityExceeded ex, WebRequest request) {
        var status = HttpStatus.TOO_MANY_REQUESTS;
        return ResponseEntity.status(status)
                .header(HttpHeaders.RETRY_AFTER, String.valueOf(ex.retryAfterSeconds()))
                .body(detail(status, "generation_busy", "Generation could not be started.", request));
    }

    @ExceptionHandler(GenerationFailure.class)
    ResponseEntity<Object> generation(GenerationFailure ex, WebRequest request) {
        HttpStatus status = switch (ex.code()) {
            case "configuration", "unavailable" -> HttpStatus.SERVICE_UNAVAILABLE;
            case "busy", "stale" -> HttpStatus.CONFLICT;
            case "validation" -> HttpStatus.BAD_REQUEST;
            case "dailyLimit", "guestLimit" -> HttpStatus.TOO_MANY_REQUESTS;
            default -> HttpStatus.BAD_GATEWAY;
        };
        return problem(status, "generation_" + ex.code(), "Generation could not be started.", request);
    }

    @ExceptionHandler(com.mortisai.guest.GuestLimit.class)
    ResponseEntity<Object> guestLimit(com.mortisai.guest.GuestLimit ex, WebRequest request) {
        return switch (ex.reason()) {
            case DISABLED ->
                problem(HttpStatus.FORBIDDEN, "guest_access_disabled", "Guest access is not available.", request);
            case NEW_GUESTS ->
                problem(HttpStatus.TOO_MANY_REQUESTS, "guest_rate_limited", "Too many new guests today.", request);
            case STORAGE ->
                problem(
                        HttpStatus.CONFLICT,
                        "guest_storage_limit",
                        "Guests cannot keep more characters or conversations.",
                        request);
        };
    }

    @ExceptionHandler(LegacyImportException.class)
    ResponseEntity<Object> legacyImport(LegacyImportException ex, WebRequest request) {
        var body = detail(
                ex.getStatus(),
                ex.getStatus() == HttpStatus.CONFLICT ? "legacy_import_overlap" : "legacy_import_rejected",
                ex.getMessage(),
                request);
        body.setProperty("errors", ex.getErrors());
        return ResponseEntity.status(ex.getStatus()).body(body);
    }

    @ExceptionHandler(com.mortisai.chatarchive.ExportFailure.class)
    ResponseEntity<Object> exportFailure(com.mortisai.chatarchive.ExportFailure ex, WebRequest request) {
        return problem(
                ex.tooLarge() ? HttpStatus.PAYLOAD_TOO_LARGE : HttpStatus.SERVICE_UNAVAILABLE,
                "export_unavailable",
                ex.getMessage(),
                request);
    }

    @ExceptionHandler(ResourceNotFoundException.class)
    ResponseEntity<Object> notFound(ResourceNotFoundException ex, WebRequest request) {
        return problem(HttpStatus.NOT_FOUND, "resource_not_found", ex.getMessage(), request);
    }

    @ExceptionHandler(InvalidReferenceException.class)
    ResponseEntity<Object> invalidReference(InvalidReferenceException ex, WebRequest request) {
        return problem(HttpStatus.BAD_REQUEST, "invalid_reference", ex.getMessage(), request);
    }

    @ExceptionHandler(DataIntegrityViolationException.class)
    ResponseEntity<Object> conflict(DataIntegrityViolationException ex, WebRequest request) {
        return problem(
                HttpStatus.CONFLICT,
                "database_conflict",
                "The operation conflicts with the current stored data.",
                request);
    }

    @ExceptionHandler(TransientDataAccessException.class)
    ResponseEntity<Object> temporarilyUnavailable(TransientDataAccessException ex, WebRequest request) {
        log.warn("Temporary database failure", ex);
        return problem(
                HttpStatus.SERVICE_UNAVAILABLE,
                "database_unavailable",
                "The database is temporarily unavailable.",
                request);
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<Object> unexpected(Exception ex, WebRequest request) {
        log.error("Unexpected API failure", ex);
        return problem(
                HttpStatus.INTERNAL_SERVER_ERROR, "internal_error", "An unexpected server error occurred.", request);
    }

    private ResponseEntity<Object> problem(HttpStatus status, String code, String message, WebRequest request) {
        return ResponseEntity.status(status).body(detail(status, code, message, request));
    }

    private ProblemDetail detail(HttpStatusCode status, String code, String message, WebRequest request) {
        var body = ProblemDetail.forStatusAndDetail(status, message);
        body.setType(URI.create("urn:mortisai:error:" + code));
        body.setProperty("code", code);
        if (request instanceof ServletWebRequest servlet)
            body.setInstance(URI.create(servlet.getRequest().getRequestURI()));
        return body;
    }
}
