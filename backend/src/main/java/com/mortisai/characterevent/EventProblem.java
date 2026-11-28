package com.mortisai.characterevent;

import org.springframework.http.HttpStatus;

/** Safe, stable gameplay errors. Ownership failures retain the generic resource-not-found response. */
public class EventProblem extends RuntimeException {
    public enum Code {
        INVITATION_STALE(
                HttpStatus.CONFLICT,
                "event_invitation_stale",
                "This invitation is no longer available. Open Character Events for current progress."),
        NOT_FOUND(HttpStatus.NOT_FOUND, "event_not_found", "Character event was not found."),
        LOCKED(HttpStatus.CONFLICT, "event_locked", "Character event conditions are not satisfied."),
        INVALID_CHOICE(HttpStatus.BAD_REQUEST, "event_invalid_choice", "The choice is not registered for this event."),
        STALE_ATTEMPT(HttpStatus.CONFLICT, "event_stale_attempt", "The event attempt is stale or does not match."),
        ALREADY_COMPLETED(HttpStatus.CONFLICT, "event_already_completed", "This event has already been completed."),
        RESOLUTION_CONFLICT(
                HttpStatus.CONFLICT, "event_resolution_conflict", "This attempt was resolved with a different choice."),
        DEFINITION_MISMATCH(HttpStatus.CONFLICT, "event_definition_mismatch", "The event definition version changed."),
        PROGRESSION_INVALID(
                HttpStatus.BAD_REQUEST,
                "event_progression_invalid",
                "The outcome cannot apply the requested relationship progression.");
        final HttpStatus status;
        final String code, message;

        Code(HttpStatus status, String code, String message) {
            this.status = status;
            this.code = code;
            this.message = message;
        }
    }

    private final Code reason;

    public EventProblem(Code reason) {
        super(reason.message);
        this.reason = reason;
    }

    public HttpStatus status() {
        return reason.status;
    }

    public String code() {
        return reason.code;
    }
}
