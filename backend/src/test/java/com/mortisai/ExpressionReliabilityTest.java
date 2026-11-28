package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.generation.*;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import java.util.function.Consumer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;

class ExpressionReliabilityTest {
    @TempDir
    Path temporary;

    static ExpressionEvaluation.Approval informed(Path path) {
        return new ExpressionEvaluation.Approval(path, ExpressionEvaluation.CostMode.INFORMED, null, null, null);
    }

    static ConversationContextBuilder.Context context() {
        return ExpressionEvaluationCases.cases().getFirst().context();
    }

    static LlmProvider fake(java.util.function.BiFunction<Cancellation, Consumer<String>, String> call) {
        return new LlmProvider() {
            public void checkConfiguration() {}

            public String generate(
                    ConversationContextBuilder.Context context, Cancellation cancellation, Consumer<String> delta) {
                return call.apply(cancellation, delta);
            }
        };
    }

    List<String> states(Path run) throws Exception {
        try (var paths = Files.list(run.resolve("attempts"))) {
            return paths.sorted()
                    .map(path -> {
                        try {
                            return ExpressionEvaluation.JSON
                                    .readTree(Files.readString(path))
                                    .path("state")
                                    .asText();
                        } catch (Exception error) {
                            throw new AssertionError(error);
                        }
                    })
                    .toList();
        }
    }

    @Test
    void reservationIsDurableExclusivePrivateAndSurvivesFatalExitBeforeInvocation() throws Exception {
        Path run = Files.createDirectory(temporary.resolve("reserved"));
        var journal = new ExpressionAttemptJournal(run);
        var calls = new AtomicInteger();
        var gate = new ExpressionEvaluation.AttemptGate(
                fake((cancel, delta) -> {
                    calls.incrementAndGet();
                    return "";
                }),
                informed(run),
                false);
        gate.arm(ctx -> {
            journal.reserve("D-old", 1);
            throw new AssertionError("simulated abrupt exit after reservation");
        });
        assertThatThrownBy(() -> gate.generate(context(), new Cancellation(), x -> {}))
                .isInstanceOf(AssertionError.class);
        assertThat(calls.get()).isZero();
        assertThat(journal.reserved(1)).isTrue();
        assertThat(states(run)).containsExactly("ATTEMPT_RESERVED");
        Path record = run.resolve("attempts/01-D-old-01-ATTEMPT_RESERVED.json");
        String saved = Files.readString(record);
        assertThat(saved).doesNotContain("prompt", "credential", "response", "xai-");
        assertThat(Files.getPosixFilePermissions(record))
                .isEqualTo(java.nio.file.attribute.PosixFilePermissions.fromString("rw-------"));
        assertThatThrownBy(() -> ExpressionAttemptJournal.writeNew(record, Map.of("replace", true)))
                .isInstanceOf(IllegalStateException.class);
        assertThat(Files.readString(record)).isEqualTo(saved);
        assertThatThrownBy(() -> new ExpressionAttemptJournal(run)).isInstanceOf(FileAlreadyExistsException.class);
        assertThatThrownBy(() -> ExpressionEvaluation.runMock(informed(run), fixtureProvider()))
                .isInstanceOf(FileAlreadyExistsException.class);
        assertThat(calls.get()).isZero();
    }

    ObservedExpressionProvider fixtureProvider() {
        return new ObservedExpressionProvider(
                new XaiSettings("fixture-only", "grok-4.7", "http://127.0.0.1:1/v1", 120, 1024));
    }

    @Test
    void fsyncFailureAfterCheckpointPublicationStopsFurtherJournalWrites() throws Exception {
        Path run = Files.createDirectory(temporary.resolve("fsync-failure"));
        var journal = new ExpressionAttemptJournal(run);
        journal.reserve("D-old", 1);
        try (var disk = org.mockito.Mockito.mockStatic(
                ExpressionAttemptJournal.class, org.mockito.Mockito.CALLS_REAL_METHODS)) {
            disk.when(() -> ExpressionAttemptJournal.syncDirectory(run.resolve("attempts")))
                    .thenThrow(new java.io.IOException("synthetic filesystem failure"));
            assertThatThrownBy(() ->
                            journal.checkpoint(ExpressionAttemptJournal.State.PROVIDER_DISPATCH_INITIATED, Map.of()))
                    .isInstanceOf(IllegalStateException.class);
        }
        assertThat(journal.reserved(1)).isTrue();
        assertThatThrownBy(() -> journal.persisted(ExpressionAttemptJournal.State.HANDLED_FAILURE_PERSISTED))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> journal.reserve("D-new", 2)).isInstanceOf(IllegalStateException.class);
        assertThat(states(run)).containsExactly("ATTEMPT_RESERVED", "PROVIDER_DISPATCH_INITIATED");
    }

    @Test
    void failedReservationPublicationNeverInvokesProviderEvenWhenFileIsVisible() throws Exception {
        Path run = Files.createDirectory(temporary.resolve("failed-reservation"));
        var journal = new ExpressionAttemptJournal(run);
        var calls = new AtomicInteger();
        var gate = new ExpressionEvaluation.AttemptGate(
                fake((token, delta) -> {
                    calls.incrementAndGet();
                    return "";
                }),
                informed(run),
                false);
        gate.arm(ctx -> journal.reserve("D-old", 1));
        try (var disk = org.mockito.Mockito.mockStatic(
                ExpressionAttemptJournal.class, org.mockito.Mockito.CALLS_REAL_METHODS)) {
            disk.when(() -> ExpressionAttemptJournal.syncDirectory(run.resolve("attempts")))
                    .thenThrow(new java.io.IOException("synthetic fsync failure"));
            assertThatThrownBy(() -> gate.generate(context(), new Cancellation(), x -> {}))
                    .isInstanceOf(IllegalStateException.class);
        }
        assertThat(calls.get()).isZero();
        assertThat(journal.reserved(1)).isTrue();
        assertThatThrownBy(() -> gate.arm(ctx -> {})).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> ExpressionEvaluation.runMock(informed(run), fixtureProvider()))
                .isInstanceOf(FileAlreadyExistsException.class);
    }

    @Test
    void lateCompletionCannotOverwriteTerminalFailureOrAuthorizeAnotherCase() throws Exception {
        Path run = Files.createDirectory(temporary.resolve("late-completion"));
        var journal = new ExpressionAttemptJournal(run);
        journal.reserve("D-old", 1);
        journal.checkpoint(ExpressionAttemptJournal.State.PROVIDER_DISPATCH_INITIATED, Map.of());
        journal.seal();
        ExpressionAttemptJournal.writeNew(run.resolve("D-old.failed.json"), Map.of("category", "timeout"));
        journal.persisted(ExpressionAttemptJournal.State.HANDLED_FAILURE_PERSISTED);
        byte[] saved = Files.readAllBytes(run.resolve("D-old.failed.json"));
        journal.checkpoint(ExpressionAttemptJournal.State.COMPLETED_RESPONSE_OBSERVED, Map.of());
        journal.checkpoint(ExpressionAttemptJournal.State.USAGE_COST_CAPTURED, Map.of("reportedCostUsd", 1));
        assertThat(states(run))
                .containsExactly("ATTEMPT_RESERVED", "PROVIDER_DISPATCH_INITIATED", "HANDLED_FAILURE_PERSISTED");
        assertThat(Files.readAllBytes(run.resolve("D-old.failed.json"))).isEqualTo(saved);
        assertThatThrownBy(() -> journal.persisted(ExpressionAttemptJournal.State.RESULT_PERSISTED))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> journal.reserve("D-new", 2)).isInstanceOf(IllegalStateException.class);
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void cancelledOrInterruptedEntryNeverInvokesProvider(boolean interrupt) {
        var calls = new AtomicInteger();
        var cancellation = new Cancellation();
        var provider = new ExpressionDeadline(
                fake((token, delta) -> {
                    calls.incrementAndGet();
                    return "unexpected";
                }),
                Duration.ofSeconds(1),
                Duration.ofSeconds(1));
        if (interrupt) Thread.currentThread().interrupt();
        else cancellation.cancel();
        try {
            assertThatThrownBy(() -> provider.generate(context(), cancellation, x -> {}))
                    .isInstanceOf(GenerationFailure.class)
                    .extracting("code")
                    .isEqualTo("cancelled");
            assertThat(calls.get()).isZero();
            assertThat(Thread.currentThread().isInterrupted()).isEqualTo(interrupt);
        } finally {
            Thread.interrupted();
        }
    }

    @Test
    void crashAfterLocalDispatchIntentNeverBecomesProofOfProviderReceipt() throws Exception {
        Path run = Files.createDirectory(temporary.resolve("intent"));
        var journal = new ExpressionAttemptJournal(run);
        journal.reserve("D-old", 1);
        journal.checkpoint(ExpressionAttemptJournal.State.PROVIDER_DISPATCH_INITIATED, Map.of());
        assertThat(states(run)).containsExactly("ATTEMPT_RESERVED", "PROVIDER_DISPATCH_INITIATED");
        assertThatThrownBy(() -> journal.reserve("D-new", 2)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> new ExpressionAttemptJournal(run)).isInstanceOf(FileAlreadyExistsException.class);
    }

    @Test
    void httpFailureConsumesOneReservationAndNeverRetriesOrResumes() throws Exception {
        try (var mock = new ExpressionUsageReportingTest.MockXai(400, response -> {})) {
            Path run = temporary.resolve("rejected");
            assertThatThrownBy(() -> ExpressionEvaluation.runMock(informed(run), mock.provider()))
                    .isInstanceOf(GenerationFailure.class);
            assertThat(mock.requests.get()).isOne();
            assertThat(states(run))
                    .containsExactly("ATTEMPT_RESERVED", "PROVIDER_DISPATCH_INITIATED", "HANDLED_FAILURE_PERSISTED");
            var failure = ExpressionEvaluation.JSON.readTree(Files.readString(run.resolve("D-old.failed.json")));
            assertThat(failure.path("attemptConsumed").asBoolean()).isTrue();
            assertThat(failure.path("attempts").asInt()).isOne();
            assertThat(failure.path("providerReport")
                            .path("httpError")
                            .path("httpStatus")
                            .asInt())
                    .isEqualTo(400);
            assertThatThrownBy(() -> ExpressionEvaluation.runMock(informed(run), mock.provider()))
                    .isInstanceOf(FileAlreadyExistsException.class);
            assertThat(mock.requests.get()).isOne();
        }
    }

    @Test
    void completedResponseAndCostSurviveFinalResultPersistenceFailure() throws Exception {
        Path run = temporary.resolve("collision");
        try (var mock = new ExpressionUsageReportingTest.MockXai(200, response -> {
            try {
                Files.writeString(run.resolve("D-old.json"), "existing record", StandardOpenOption.CREATE_NEW);
            } catch (Exception error) {
                throw new AssertionError(error);
            }
        })) {
            assertThatThrownBy(() -> ExpressionEvaluation.runMock(informed(run), mock.provider()))
                    .isInstanceOf(IllegalStateException.class);
            assertThat(mock.requests.get()).isOne();
            assertThat(Files.readString(run.resolve("D-old.json"))).isEqualTo("existing record");
            assertThat(states(run))
                    .containsExactly(
                            "ATTEMPT_RESERVED",
                            "PROVIDER_DISPATCH_INITIATED",
                            "COMPLETED_RESPONSE_OBSERVED",
                            "USAGE_COST_CAPTURED",
                            "HANDLED_FAILURE_PERSISTED");
            var cost = ExpressionEvaluation.JSON.readTree(
                    Files.readString(run.resolve("attempts/01-D-old-04-USAGE_COST_CAPTURED.json")));
            assertThat(cost.path("reportedCostUsd").decimalValue()).isEqualByComparingTo("0.20");
            assertThat(cost.path("usage")
                            .path("output_tokens_details")
                            .path("reasoning_tokens")
                            .asInt())
                    .isEqualTo(2000);
            assertThat(Files.readString(run.resolve("D-old.failed.json"))).doesNotContain("existing record");
            assertThat(Files.exists(run.resolve("D-new.request.json"))).isFalse();
        }
    }

    @Test
    void terminalPublicationFailureRemainsExclusiveAndIsNotRetried() throws Exception {
        Path destination = temporary.resolve("existing-failure.json");
        Files.writeString(destination, "preserved evidence");
        var calls = new AtomicInteger();
        assertThatThrownBy(() -> ExpressionEvaluation.persistFailure(() -> {
                    calls.incrementAndGet();
                    ExpressionAttemptJournal.writeNew(destination, Map.of("category", "timeout"));
                }))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("Cannot durably publish exclusive evaluation record");
        assertThat(calls.get()).isOne();
        assertThat(Files.readString(destination)).isEqualTo("preserved evidence");
    }

    @Test
    void interruptionDuringFailureReportingPreservesDurableEvidenceAndOriginalFailure() throws Exception {
        Path run = temporary.resolve("interrupted-failure-report");
        var failure = new AtomicReference<Throwable>();
        var restored = new AtomicBoolean();
        var owner = new AtomicReference<Thread>();
        try (var mock = new ExpressionUsageReportingTest.MockXai(400, response -> {})) {
            var delegate = mock.provider();
            var provider = org.mockito.Mockito.mock(
                    ObservedExpressionProvider.class, org.mockito.AdditionalAnswers.delegatesTo(delegate));
            org.mockito.Mockito.doAnswer(invocation -> {
                        // Arrive after runInternal has consumed its initial interruption flag.
                        var report = delegate.report();
                        if (report.containsKey("httpError")) owner.get().interrupt();
                        return report;
                    })
                    .when(provider)
                    .report();
            Thread runner = Thread.ofPlatform().unstarted(() -> {
                try {
                    ExpressionEvaluation.runMock(informed(run), provider);
                } catch (Throwable error) {
                    failure.set(error);
                    restored.set(Thread.currentThread().isInterrupted());
                }
            });
            owner.set(runner);
            runner.start();
            runner.join(6000);
            try {
                assertThat(runner.isAlive()).isFalse();
                assertThat(failure.get()).isInstanceOf(GenerationFailure.class);
                assertThat(((GenerationFailure) failure.get()).code()).isEqualTo("providerRequest");
                assertThat(restored.get()).isTrue();
                assertThat(mock.requests.get()).isOne();
                assertThat(states(run))
                        .containsExactly(
                                "ATTEMPT_RESERVED", "PROVIDER_DISPATCH_INITIATED", "HANDLED_FAILURE_PERSISTED");
                var record = ExpressionEvaluation.JSON.readTree(Files.readString(run.resolve("D-old.failed.json")));
                assertThat(record.path("attempts").asInt()).isOne();
                assertThat(Files.exists(run.resolve("D-new.request.json"))).isFalse();
            } finally {
                runner.interrupt();
                runner.join(3000);
            }
        }
    }

    @Test
    void successfulPartialResultsArePreservedWhenFourthCaseFails() throws Exception {
        Path run = temporary.resolve("partial");
        var count = new AtomicInteger();
        try (var mock = new ExpressionUsageReportingTest.MockXai(200, response -> {
            if (count.incrementAndGet() == 4) response.put("model", "unexpected");
        })) {
            assertThatThrownBy(() -> ExpressionEvaluation.runMock(informed(run), mock.provider()))
                    .isInstanceOf(GenerationFailure.class);
            assertThat(mock.requests.get()).isEqualTo(4);
            var previous = new HashMap<Path, byte[]>();
            for (String id : List.of("D-old", "D-new", "R-new")) {
                Path file = run.resolve(id + ".json");
                previous.put(file, Files.readAllBytes(file));
                assertThat(ExpressionEvaluation.JSON
                                .readTree(Files.readString(file))
                                .path("raw")
                                .asText())
                        .isEqualTo(ExpressionUsageReportingTest.RAW);
            }
            assertThat(states(run).stream().filter("RESULT_PERSISTED"::equals).count())
                    .isEqualTo(3);
            assertThat(states(run).getLast()).isEqualTo("HANDLED_FAILURE_PERSISTED");
            assertThatThrownBy(() -> ExpressionEvaluation.runMock(informed(run), mock.provider()))
                    .isInstanceOf(FileAlreadyExistsException.class);
            for (var entry : previous.entrySet())
                assertThat(Files.readAllBytes(entry.getKey())).isEqualTo(entry.getValue());
            assertThat(mock.requests.get()).isEqualTo(4);
            assertThat(Files.exists(run.resolve("L-old.request.json"))).isFalse();
        }
    }

    @Test
    void timeoutCancelsAndCleansUpDelegateWithoutWaitingIndefinitely() {
        var cancel = new Cancellation();
        var closed = new AtomicBoolean();
        var provider = new ExpressionDeadline(
                fake((token, delta) -> {
                    token.onCancel(() -> closed.set(true));
                    try {
                        new CountDownLatch(1).await();
                    } catch (InterruptedException expected) {
                        Thread.currentThread().interrupt();
                    }
                    throw new GenerationFailure("cancelled");
                }),
                Duration.ofMillis(150),
                Duration.ofSeconds(1));
        long start = System.nanoTime();
        assertThatThrownBy(() -> provider.generate(context(), cancel, x -> {}))
                .isInstanceOf(GenerationFailure.class)
                .extracting("code")
                .isEqualTo("timeout");
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofSeconds(3));
        assertThat(cancel.isCancelled()).isTrue();
        assertThat(closed.get()).isTrue();
        assertThat(provider.cleanupComplete()).isTrue();
    }

    @Test
    void uncooperativeDelegateCannotExtendForegroundCleanupBound() throws Exception {
        var release = new CountDownLatch(1);
        var stopped = new CountDownLatch(1);
        var provider = new ExpressionDeadline(
                fake((token, delta) -> {
                    try {
                        while (release.getCount() != 0) {
                            try {
                                release.await();
                            } catch (InterruptedException ignored) {
                            }
                        }
                        return "";
                    } finally {
                        stopped.countDown();
                    }
                }),
                Duration.ofMillis(100),
                Duration.ofMillis(100));
        try {
            long start = System.nanoTime();
            assertThatThrownBy(() -> provider.generate(context(), new Cancellation(), x -> {}))
                    .isInstanceOf(GenerationFailure.class);
            assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofSeconds(2));
            assertThat(provider.cleanupComplete()).isFalse();
        } finally {
            release.countDown();
            assertThat(stopped.await(2, TimeUnit.SECONDS)).isTrue();
        }
    }

    @Test
    void deadlineAlsoBoundsWaitingForInitialHeaders() throws Exception {
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var calls = new AtomicInteger();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/responses", exchange -> {
            calls.incrementAndGet();
            exchange.getRequestBody().readAllBytes();
            entered.countDown();
            try {
                release.await(5, TimeUnit.SECONDS);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            } finally {
                exchange.close();
            }
        });
        server.start();
        try {
            var provider = new ObservedExpressionProvider(new XaiSettings(
                    "fixture-only",
                    "grok-4.7",
                    "http://127.0.0.1:" + server.getAddress().getPort() + "/v1",
                    120,
                    1024));
            Path run = temporary.resolve("no-headers");
            assertThatThrownBy(() -> ExpressionEvaluation.runMock(
                            informed(run), provider, Duration.ofMillis(500), Duration.ofSeconds(2)))
                    .isInstanceOf(GenerationFailure.class)
                    .extracting("code")
                    .isEqualTo("timeout");
            assertThat(entered.getCount()).isZero();
            assertThat(calls.get()).isOne();
            var failure = ExpressionEvaluation.JSON.readTree(Files.readString(run.resolve("D-old.failed.json")));
            assertThat(failure.path("deadlineCleanupComplete").asBoolean()).isTrue();
            assertThat(states(run))
                    .containsExactly("ATTEMPT_RESERVED", "PROVIDER_DISPATCH_INITIATED", "HANDLED_FAILURE_PERSISTED");
        } finally {
            release.countDown();
            server.stop(0);
        }
    }

    @Test
    void sealedJournalDiscardsLateCallbacksAndEnforcesSixReservationMaximum() throws Exception {
        Path run = Files.createDirectory(temporary.resolve("six"));
        var journal = new ExpressionAttemptJournal(run);
        int i = 0;
        for (String id : List.of("D-old", "D-new", "R-new", "R-old", "L-old", "L-new")) {
            journal.reserve(id, ++i);
            journal.checkpoint(ExpressionAttemptJournal.State.PROVIDER_DISPATCH_INITIATED, Map.of());
            journal.checkpoint(ExpressionAttemptJournal.State.COMPLETED_RESPONSE_OBSERVED, Map.of());
            journal.checkpoint(ExpressionAttemptJournal.State.USAGE_COST_CAPTURED, Map.of());
            journal.persisted(ExpressionAttemptJournal.State.RESULT_PERSISTED);
            journal.checkpoint(ExpressionAttemptJournal.State.COMPLETED_RESPONSE_OBSERVED, Map.of("raw", "not saved"));
        }
        assertThatThrownBy(() -> journal.reserve("D-old", 7)).isInstanceOf(IllegalStateException.class);
        assertThat(states(run)).hasSize(30);
    }

    static java.util.stream.Stream<Arguments> streamPlans() {
        return Arrays.stream(ExpressionEvaluationPlan.values())
                .flatMap(plan ->
                        java.util.stream.Stream.of(false, true).map(interrupt -> Arguments.of(interrupt, plan)));
    }

    @ParameterizedTest
    @MethodSource("streamPlans")
    void blockedSseReadIsBoundedAndCleansUpOnDeadlineOrInterruption(boolean interrupt, ExpressionEvaluationPlan plan)
            throws Exception {
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var calls = new AtomicInteger();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/responses", exchange -> {
            calls.incrementAndGet();
            exchange.getRequestBody().readAllBytes();
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
            exchange.sendResponseHeaders(200, 0);
            try {
                exchange.getResponseBody().write(": initial\n\n".getBytes());
                exchange.getResponseBody().flush();
                entered.countDown();
                release.await(); // Keep the body open without more data, so the client's next read stalls.
            } catch (InterruptedException stop) {
                Thread.currentThread().interrupt();
            } finally {
                exchange.close();
            }
        });
        server.start();
        Path run = temporary.resolve(interrupt ? "interrupted" : "blocked");
        var failure = new AtomicReference<Throwable>();
        var restored = new AtomicBoolean();
        var provider = new ObservedExpressionProvider(new XaiSettings(
                "fixture-only",
                "grok-4.7",
                "http://127.0.0.1:" + server.getAddress().getPort() + "/v1",
                120,
                1024));
        Thread runner = Thread.ofPlatform().unstarted(() -> {
            try {
                ExpressionEvaluation.runMock(
                        new ExpressionEvaluation.Approval(
                                run, ExpressionEvaluation.CostMode.INFORMED, null, null, null, plan),
                        provider,
                        Duration.ofMillis(interrupt ? 10000 : 700),
                        Duration.ofSeconds(2));
            } catch (Throwable error) {
                failure.set(error);
                restored.set(Thread.currentThread().isInterrupted());
            }
        });
        try {
            runner.start();
            assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
            if (interrupt) runner.interrupt();
            runner.join(6000);
            assertThat(runner.isAlive()).isFalse();
            assertThat(failure.get()).isInstanceOf(GenerationFailure.class);
            assertThat(((GenerationFailure) failure.get()).code()).isEqualTo(interrupt ? "cancelled" : "timeout");
            assertThat(restored.get()).isEqualTo(interrupt);
            assertThat(calls.get()).isOne();
            var record = ExpressionEvaluation.JSON.readTree(
                    Files.readString(run.resolve(plan.caseOrder().getFirst() + ".failed.json")));
            // Local worker/hook completion is the cleanup oracle. Remote write failures depend on
            // TCP buffering and JDK body draining, and need not be observable within a fixed delay.
            assertThat(record.path("deadlineCleanupComplete").asBoolean()).isTrue();
            assertThat(record.path("interruptionObserved").asBoolean()).isEqualTo(interrupt);
            assertThat(states(run))
                    .containsExactly("ATTEMPT_RESERVED", "PROVIDER_DISPATCH_INITIATED", "HANDLED_FAILURE_PERSISTED");
            assertThat(Files.exists(run.resolve(plan.caseOrder().get(1) + ".request.json")))
                    .isFalse();
        } finally {
            release.countDown();
            runner.interrupt();
            runner.join(3000);
            server.stop(0);
        }
    }
}
