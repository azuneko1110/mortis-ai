package com.mortisai;

import com.mortisai.generation.*;
import java.math.BigDecimal;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.function.Consumer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Test-only foreground runner: one supervised provider worker, no Spring/database or unattended job. */
final class ExpressionEvaluation {
    private ExpressionEvaluation() {}

    static final JsonMapper JSON = JsonMapper.builder().build();
    private static final JsonMapper APPROVAL_JSON = JsonMapper.builder()
            .enable(tools.jackson.core.StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .build();
    static final BigDecimal MAX_BUDGET = new BigDecimal("1.00");

    enum CostMode {
        STRICT("strict-budget"),
        INFORMED("informed-cost");
        final String value;

        CostMode(String value) {
            this.value = value;
        }

        static CostMode parse(String value) {
            return Arrays.stream(values())
                    .filter(mode -> mode.value.equals(value))
                    .findFirst()
                    .orElseThrow(() ->
                            new IllegalArgumentException("Explicit strict-budget or informed-cost mode required"));
        }
    }

    record Approval(
            Path directory,
            CostMode mode,
            BigDecimal budget,
            BigDecimal reserve,
            BigDecimal planningEstimate,
            ExpressionEvaluationPlan plan) {
        Approval(Path directory, CostMode mode, BigDecimal budget, BigDecimal reserve, BigDecimal estimate) {
            this(directory, mode, budget, reserve, estimate, ExpressionEvaluationPlan.EXPRESSION_STYLE_AB_V1);
        }
    }

    static String revision() throws Exception {
        var process = new ProcessBuilder("git", "rev-parse", "HEAD").start();
        String value =
                new String(process.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8).strip();
        if (process.waitFor() != 0 || !value.matches("[0-9a-f]{40}"))
            throw new IllegalStateException("Git revision unavailable");
        return value;
    }

    /** Strict mode delegates to the existing reservation gate; informed mode has no dollar reservation. */
    static final class AttemptGate implements LlmProvider {
        private final LlmProvider adapter;
        private final DialogueEvaluationRun.Gate strict;
        private Consumer<ConversationContextBuilder.Context> preflight;
        private int informedAttempts;
        private final ExpressionEvaluationPlan plan;
        private boolean stopped;

        AttemptGate(LlmProvider adapter, Approval approval, boolean live) {
            this.adapter = adapter;
            this.plan = approval.plan();
            if (approval.mode() == CostMode.STRICT) {
                strict = new DialogueEvaluationRun.Gate();
                strict.begin(new DialogueEvaluationRun(
                        live ? "xai" : "fake",
                        "grok-4.7",
                        adapter,
                        approval.directory(),
                        plan.maxAttempts(),
                        approval.budget(),
                        approval.reserve()));
            } else strict = null;
        }

        synchronized int attempts() {
            return strict == null ? informedAttempts : strict.attempts();
        }

        synchronized void arm(Consumer<ConversationContextBuilder.Context> action) {
            if (stopped || preflight != null) throw new IllegalStateException("Evaluation stopped or already armed");
            preflight = Objects.requireNonNull(action);
        }

        @Override
        public int timeoutSeconds() {
            return adapter.timeoutSeconds();
        }

        @Override
        public void checkConfiguration() {
            adapter.checkConfiguration();
        }

        @Override
        public synchronized String generate(
                ConversationContextBuilder.Context context, Cancellation cancellation, Consumer<String> delta) {
            var check = preflight;
            preflight = null;
            if (stopped || check == null || attempts() >= plan.maxAttempts())
                throw new IllegalStateException("Unarmed or exhausted evaluation");
            try {
                if (strict != null) {
                    strict.arm(check);
                    return strict.generate(context, cancellation, delta);
                }
                check.accept(context);
                informedAttempts++; // Consume the permission before a possibly billed/uncertain dispatch.
                return adapter.generate(context, cancellation, delta);
            } catch (RuntimeException error) {
                stopped = true;
                throw error;
            }
        }
    }

    static void run(Approval approval, ObservedExpressionProvider adapter) throws Exception {
        require(adapter.isOfficialEndpoint(), "Live evaluation requires the fixed official endpoint");
        runInternal(approval, adapter, true, Duration.ofSeconds(adapter.timeoutSeconds()), Duration.ofSeconds(2));
    }

    static void runMock(Approval approval, ObservedExpressionProvider adapter) throws Exception {
        require(adapter.isFixtureEndpoint(), "Mock evaluation requires loopback and fixture-only credentials");
        runMock(approval, adapter, Duration.ofSeconds(adapter.timeoutSeconds()), Duration.ofSeconds(2));
    }

    static void runMock(Approval approval, ObservedExpressionProvider adapter, Duration deadline, Duration cleanup)
            throws Exception {
        require(adapter.isFixtureEndpoint(), "Mock evaluation requires loopback and fixture-only credentials");
        runInternal(approval, adapter, false, deadline, cleanup);
    }

    private static void runInternal(
            Approval approval, LlmProvider adapter, boolean live, Duration deadline, Duration cleanup)
            throws Exception {
        var plan = approval.plan();
        var cases = plan.cases();
        var requestHashes = plan.requestSha256();
        Path directory = approval.directory().toAbsolutePath().normalize();
        Files.createDirectory(
                directory, PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")));
        ExpressionAttemptJournal.syncDirectory(directory.getParent());
        var manifest = new LinkedHashMap<String, Object>();
        manifest.put("planId", plan.name());
        manifest.put("caseOrder", plan.caseOrder());
        manifest.put("requestSha256", requestHashes);
        manifest.put("guidanceRevisions", plan.guidanceRevisions(revision()));
        manifest.put("mode", live ? "live" : "mock");
        manifest.put("provider", live ? "xai" : "fake");
        manifest.put("model", "grok-4.7");
        manifest.put("maxRequests", plan.maxAttempts());
        manifest.put("maxOutputTokens", 1024);
        manifest.put("costMode", approval.mode().value);
        manifest.put("budgetUsd", approval.budget());
        manifest.put("reserveUsd", approval.reserve());
        manifest.put("planningEstimateUsd", approval.planningEstimate());
        manifest.put("strictReservationEnforced", approval.mode() == CostMode.STRICT);
        manifest.put("acknowledgeUncertainReasoningCharges", approval.mode() == CostMode.INFORMED);
        manifest.put("acknowledgeNoGuaranteedUsdLimit", approval.mode() == CostMode.INFORMED);
        manifest.put("revision", revision());
        manifest.put("planSha256", plan.planHash());
        manifest.put("fixtureSha256", plan.fixtureHash());
        manifest.put("fixture", ExpressionEvaluationCases.fixture());
        manifest.put("wholeStreamDeadlineMillis", deadline.toMillis());
        manifest.put("cleanupBoundMillis", cleanup.toMillis());
        write(directory.resolve("manifest.json"), manifest);
        var journal = new ExpressionAttemptJournal(directory, plan);
        if (adapter instanceof ObservedExpressionProvider observed)
            observed.checkpoints(checkpoint ->
                    journal.checkpoint(ExpressionAttemptJournal.State.valueOf(checkpoint.name()), observed.report()));
        var bounded = new ExpressionDeadline(adapter, deadline, cleanup);
        var gate = new AttemptGate(bounded, approval, live);
        BigDecimal reportedTotal = BigDecimal.ZERO;
        for (var item : cases) {
            if (adapter instanceof ObservedExpressionProvider observed)
                observed.expectedRequestSha256(requestHashes.get(item.id()));
            gate.arm(context -> {
                if (!context.equals(item.context())) throw new IllegalStateException("Case context changed");
                var request = new LinkedHashMap<String, Object>();
                request.put("planId", plan.name());
                request.put("requestSha256", requestHashes.get(item.id()));
                request.put("id", item.id());
                request.put("guidance", item.guidance());
                request.put("style", item.style());
                request.put("context", context);
                request.put("planSha256", plan.planHash());
                request.put("costMode", approval.mode().value);
                request.put("reservedUsd", approval.reserve());
                write(directory.resolve(item.id() + ".request.json"), request);
                journal.reserve(item.id(), gate.attempts() + 1);
            });
            var text = new StringBuilder();
            int beforeAttempts = gate.attempts();
            try {
                String result = gate.generate(item.context(), new Cancellation(), text::append);
                if (!result.equals(text.toString())) throw new IllegalStateException("Stream/final text mismatch");
                Map<String, Object> report =
                        adapter instanceof ObservedExpressionProvider observed ? observed.report() : Map.of();
                var record = new LinkedHashMap<String, Object>();
                record.put("planId", plan.name());
                record.put("id", item.id());
                record.put("mode", live ? "live" : "mock");
                record.put("raw", result);
                record.put("usage", report.get("usage"));
                record.put("reportedCostUsd", report.get("reportedCostUsd"));
                record.put("providerReport", report);
                record.put("humanScores", null);
                if (adapter instanceof ObservedExpressionProvider) {
                    BigDecimal actual = (BigDecimal) report.get("reportedCostUsd");
                    if (actual == null) throw new IllegalStateException("Completed request lacks reported cost");
                    reportedTotal = reportedTotal.add(actual);
                    record.put("cumulativeReportedCostUsd", reportedTotal);
                }
                // Persist the completed response and available usage BEFORE enforcing any post-response stop.
                write(directory.resolve(item.id() + ".json"), record);
                journal.persisted(ExpressionAttemptJournal.State.RESULT_PERSISTED);
                if (approval.mode() == CostMode.STRICT
                        && adapter instanceof ObservedExpressionProvider
                        && (((BigDecimal) report.get("reportedCostUsd")).compareTo(approval.reserve()) > 0
                                || reportedTotal.compareTo(approval.budget()) > 0))
                    throw new IllegalStateException("Reported charge exceeded the strict attested bound");
            } catch (RuntimeException error) {
                // FileChannel durability writes are interruptible; preserve evidence before restoring cancellation.
                boolean interrupted = Thread.interrupted();
                try {
                    journal.seal();
                    persistFailure(() -> {
                        var failure = new LinkedHashMap<String, Object>();
                        boolean reserved = journal.reserved(beforeAttempts + 1);
                        failure.put("planId", plan.name());
                        failure.put("id", item.id());
                        failure.put("attemptConsumed", reserved || gate.attempts() > beforeAttempts);
                        failure.put(
                                "attempts", Math.max(gate.attempts(), reserved ? beforeAttempts + 1 : beforeAttempts));
                        failure.put("deadlineCleanupComplete", bounded.cleanupComplete());
                        failure.put(
                                "interruptionObserved",
                                interrupted
                                        || error instanceof GenerationFailure g
                                                && g.code().equals("cancelled"));
                        failure.put(
                                "category",
                                error instanceof GenerationFailure g
                                        ? g.code()
                                        : error.getClass().getSimpleName());
                        if (adapter instanceof ObservedExpressionProvider observed)
                            failure.put("providerReport", observed.report());
                        write(directory.resolve(item.id() + ".failed.json"), failure);
                        if (reserved) journal.persisted(ExpressionAttemptJournal.State.HANDLED_FAILURE_PERSISTED);
                    });
                    throw error; // No retry, repair, fallback, continuation or resumption.
                } finally {
                    if (interrupted) Thread.currentThread().interrupt();
                }
            }
        }
        if (gate.attempts() != plan.maxAttempts())
            throw new IllegalStateException("Expected exactly the selected plan dispatch count");
        System.out.println("Expression evaluation records: " + directory);
    }

    static void write(Path path, Object value) {
        ExpressionAttemptJournal.writeNew(path, value);
    }

    static void persistFailure(Runnable publication) {
        // A later owner interrupt can arrive after the catch block cleared its initial flag.
        // Isolate only terminal evidence writes; the foreground owner waits for completion
        // without forwarding cancellation to this writer or retrying any filesystem operation.
        var task = new FutureTask<Void>(() -> {
            publication.run();
            return null;
        });
        Thread.ofVirtual().name("expression-evaluation-failure-record").start(task);
        boolean interrupted = false;
        try {
            for (; ; ) {
                try {
                    task.get();
                    return;
                } catch (InterruptedException ignored) {
                    interrupted = true;
                } catch (ExecutionException failed) {
                    if (failed.getCause() instanceof RuntimeException runtime) throw runtime;
                    if (failed.getCause() instanceof Error fatal) throw fatal;
                    throw new IllegalStateException("Cannot persist evaluation failure evidence");
                }
            }
        } finally {
            if (interrupted) Thread.currentThread().interrupt();
        }
    }

    private static void require(boolean condition, String message) {
        if (!condition) throw new IllegalArgumentException(message);
    }

    private static boolean yes(JsonNode node, String key) {
        return node.path(key).isBoolean() && node.path(key).asBoolean();
    }

    private static BigDecimal positive(JsonNode node, String key) {
        require(node.path(key).isString() || node.path(key).isNumber(), "Missing numeric approval field");
        BigDecimal value = new BigDecimal(node.path(key).asText());
        require(value.signum() > 0, "Positive approval amount required");
        return value;
    }

    static Approval parseApproval(JsonNode a, String revision, String planHash, String fixtureHash) {
        return parseApproval(a, revision, planHash, fixtureHash, ExpressionEvaluationPlan.EXPRESSION_STYLE_AB_V1);
    }

    static Approval parseApproval(
            JsonNode a, String revision, String planHash, String fixtureHash, ExpressionEvaluationPlan plan) {
        require(
                a.path("planId").isString()
                        && a.path("planId").asText().equals(plan.name())
                        && a.path("caseOrder").equals(JSON.valueToTree(plan.caseOrder()))
                        && a.path("requestSha256").equals(JSON.valueToTree(plan.requestSha256()))
                        && a.path("guidanceRevisions").equals(JSON.valueToTree(plan.guidanceRevisions(revision))),
                "Approval does not match the fixed plan, case order, requests or guidance revisions");
        require(
                yes(a, "approved")
                        && a.path("provider").asText().equals("xai")
                        && a.path("model").asText().equals("grok-4.7")
                        && a.path("maxRequests").isIntegralNumber()
                        && a.path("maxRequests").canConvertToInt()
                        && a.path("maxRequests").asInt() == plan.maxAttempts()
                        && a.path("maxOutputTokens").isIntegralNumber()
                        && a.path("maxOutputTokens").canConvertToInt()
                        && a.path("maxOutputTokens").asInt() == 1024,
                "Explicit xAI/grok-4.7/plan-specific-attempt/1024-visible-token approval required");
        require(
                yes(a, "syntheticDataOnly") && yes(a, "dedicatedEvaluationKey"),
                "Synthetic-only scope and dedicated non-production credential approval required");
        CostMode mode = CostMode.parse(a.path("mode").asText());
        var allowed = new HashSet<>(Set.of(
                "approved",
                "mode",
                "provider",
                "model",
                "maxRequests",
                "maxOutputTokens",
                "planId",
                "caseOrder",
                "requestSha256",
                "guidanceRevisions",
                "syntheticDataOnly",
                "dedicatedEvaluationKey",
                "planSha256",
                "fixtureSha256",
                "revision",
                "directory"));
        allowed.addAll(
                mode == CostMode.STRICT
                        ? Set.of("budgetUsd", "reserveUsd", "allInBoundVerified", "boundEvidence")
                        : Set.of(
                                "acknowledgeUncertainReasoningCharges",
                                "acknowledgeNoGuaranteedUsdLimit",
                                "planningEstimateUsd"));
        require(
                a.properties().stream().allMatch(entry -> allowed.contains(entry.getKey())),
                "Unexpected or mixed approval fields");
        BigDecimal budget = null, reserve = null, estimate = null;
        if (mode == CostMode.STRICT) {
            require(
                    yes(a, "allInBoundVerified")
                            && a.path("boundEvidence").isString()
                            && !a.path("boundEvidence").asText().isBlank(),
                    "Verified all-in reservation including billable reasoning required");
            budget = positive(a, "budgetUsd");
            reserve = positive(a, "reserveUsd");
            require(
                    budget.compareTo(MAX_BUDGET) <= 0
                            && reserve.multiply(BigDecimal.valueOf(plan.maxAttempts()))
                                            .compareTo(budget)
                                    <= 0,
                    "Reservation exceeds approved strict budget (maximum USD 1.00)");
        } else {
            require(
                    yes(a, "acknowledgeUncertainReasoningCharges") && yes(a, "acknowledgeNoGuaranteedUsdLimit"),
                    "Explicit uncertain-reasoning and no-guaranteed-dollar-limit acknowledgments required");
            if (a.hasNonNull("planningEstimateUsd")) estimate = positive(a, "planningEstimateUsd");
        }
        require(
                a.path("planSha256").asText().equals(planHash)
                        && a.path("fixtureSha256").asText().equals(fixtureHash)
                        && a.path("revision").asText().equals(revision),
                "Approval does not match reviewed fixture/plan/revision");
        Path directory = Path.of(a.path("directory").asText());
        require(
                directory.isAbsolute() && !Files.exists(directory) && Files.isDirectory(directory.getParent()),
                "New absolute run directory with an existing parent required");
        return new Approval(directory, mode, budget, reserve, estimate, plan);
    }

    static Approval approval(Path path) throws Exception {
        return approval(path, ExpressionEvaluationPlan.EXPRESSION_STYLE_AB_V1);
    }

    static Approval approval(Path path, ExpressionEvaluationPlan plan) throws Exception {
        var result = parseApproval(readApproval(path), revision(), plan.planHash(), plan.fixtureHash(), plan);
        var status = new ProcessBuilder("git", "status", "--porcelain").start();
        require(
                status.getInputStream().readAllBytes().length == 0 && status.waitFor() == 0,
                "Review and commit harness before live execution");
        return result;
    }

    static JsonNode readApproval(Path path) {
        try {
            return APPROVAL_JSON.readTree(Files.readString(path));
        } catch (Exception error) {
            throw new IllegalArgumentException("Invalid or missing approval document");
        }
    }
}
