package com.mortisai;

import com.mortisai.generation.ExpressionEvaluationPlan;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Instant;
import java.util.*;

/** Evaluation-only append-only journal. A reservation is permission consumed, not proof of network receipt. */
final class ExpressionAttemptJournal {
    enum State {
        ATTEMPT_RESERVED,
        PROVIDER_DISPATCH_INITIATED,
        COMPLETED_RESPONSE_OBSERVED,
        USAGE_COST_CAPTURED,
        RESULT_PERSISTED,
        HANDLED_FAILURE_PERSISTED
    }

    private final Path directory;
    private final ExpressionEvaluationPlan plan;
    private String id;
    private int attempt, sequence;
    private State state;
    private boolean callbacks;
    private boolean writeFailed;

    ExpressionAttemptJournal(Path run) throws Exception {
        this(run, ExpressionEvaluationPlan.EXPRESSION_STYLE_AB_V1);
    }

    ExpressionAttemptJournal(Path run, ExpressionEvaluationPlan plan) throws Exception {
        this.plan = plan;
        directory = run.resolve("attempts");
        Files.createDirectory(
                directory, PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")));
        syncDirectory(run);
    }

    synchronized void reserve(String id, int attempt) {
        if (writeFailed
                || attempt < 1
                || attempt > plan.maxAttempts()
                || attempt != this.attempt + 1
                || !plan.caseOrder().get(attempt - 1).equals(id)
                || (this.attempt > 0 && state != State.RESULT_PERSISTED))
            throw new IllegalStateException("Invalid journal reservation");
        this.id = id;
        this.attempt = attempt;
        sequence = 0;
        state = null;
        callbacks = true;
        append(State.ATTEMPT_RESERVED, Map.of());
    }

    synchronized boolean reserved(int attempt) {
        return this.attempt == attempt
                && (state != null
                        || Files.isRegularFile(directory.resolve(
                                String.format(Locale.ROOT, "%02d-%s-01-ATTEMPT_RESERVED.json", attempt, id))));
    }

    synchronized void checkpoint(State next, Map<String, Object> report) {
        if (writeFailed) throw new IllegalStateException("Journal publication failed; no further writes permitted");
        if (!callbacks) return; // A timed-out/finished attempt can never advance into a later case.
        State expected = switch (next) {
            case PROVIDER_DISPATCH_INITIATED -> State.ATTEMPT_RESERVED;
            case COMPLETED_RESPONSE_OBSERVED -> State.PROVIDER_DISPATCH_INITIATED;
            case USAGE_COST_CAPTURED -> State.COMPLETED_RESPONSE_OBSERVED;
            default -> throw new IllegalStateException("Invalid observation checkpoint");
        };
        if (state != expected) throw new IllegalStateException("Out-of-order observation checkpoint");
        // The callback supplies the observer's existing sanitized numeric projection only.
        var safe = new LinkedHashMap<String, Object>();
        if (next == State.USAGE_COST_CAPTURED) {
            if (report.containsKey("usage")) safe.put("usage", report.get("usage"));
            if (report.containsKey("reportedCostUsd")) safe.put("reportedCostUsd", report.get("reportedCostUsd"));
        }
        append(next, safe);
    }

    synchronized void seal() {
        callbacks = false;
    }

    synchronized void persisted(State next) {
        if (writeFailed) throw new IllegalStateException("Journal publication failed; no further writes permitted");
        if (state == null && reserved(attempt)) {
            state = State.ATTEMPT_RESERVED;
            sequence = 1;
        }
        if (state == null || (next != State.RESULT_PERSISTED && next != State.HANDLED_FAILURE_PERSISTED))
            throw new IllegalStateException("Invalid persistence checkpoint");
        if (next == State.RESULT_PERSISTED && state != State.USAGE_COST_CAPTURED)
            throw new IllegalStateException("Result preceded completion evidence");
        callbacks = false;
        append(next, Map.of());
    }

    private void append(State next, Map<String, Object> safe) {
        var record = new LinkedHashMap<String, Object>();
        record.put("planId", plan.name());
        record.put("caseId", id);
        record.put("attempt", attempt);
        record.put("sequence", sequence + 1);
        record.put("state", next.name());
        record.put("observedAtUtc", Instant.now().toString());
        record.putAll(safe);
        try {
            writeNew(
                    directory.resolve(
                            String.format(Locale.ROOT, "%02d-%s-%02d-%s.json", attempt, id, sequence + 1, next.name())),
                    record);
            sequence++;
            state = next;
        } catch (RuntimeException error) {
            // Publication may have succeeded before fsync failed. Never reuse that sequence or infer durability.
            writeFailed = true;
            callbacks = false;
            throw error;
        }
    }

    static void syncDirectory(Path directory) throws java.io.IOException {
        try (var channel = FileChannel.open(directory, StandardOpenOption.READ)) {
            channel.force(true);
        }
    }

    static void writeNew(Path destination, Object value) {
        Path temporary = null;
        try {
            byte[] bytes = (ExpressionEvaluation.JSON
                                    .writerWithDefaultPrettyPrinter()
                                    .writeValueAsString(value) + "\n")
                    .getBytes(StandardCharsets.UTF_8);
            temporary = Files.createTempFile(
                    destination.getParent(),
                    ".pending-",
                    ".json",
                    PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")));
            try (var channel = FileChannel.open(temporary, StandardOpenOption.WRITE)) {
                var buffer = ByteBuffer.wrap(bytes);
                while (buffer.hasRemaining()) channel.write(buffer);
                channel.force(true);
            }
            // Atomic create-if-absent publication; ATOMIC_MOVE may replace an existing file on some systems.
            Files.createLink(destination, temporary);
            syncDirectory(destination.getParent());
        } catch (Exception error) {
            throw new IllegalStateException("Cannot durably publish exclusive evaluation record");
        } finally {
            if (temporary != null)
                try {
                    Files.deleteIfExists(temporary);
                    syncDirectory(destination.getParent());
                } catch (java.io.IOException ignored) {
                    /* A complete published record remains; orphan temp files never permit resumption. */
                }
        }
    }
}
