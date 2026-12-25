package com.mortisai.generation;

import com.mortisai.characterstate.StateEvaluationWorker;
import com.mortisai.common.exception.ResourceNotFoundException;
import com.mortisai.conversation.ConversationRepository;
import com.mortisai.lore.LoreContextBuilder;
import com.mortisai.memory.MemoryExtractionWorker;
import com.mortisai.memory.MemoryRetrievalService;
import com.mortisai.message.ReplyPresentationStream;
import com.mortisai.message.dto.MessageResponse;
import com.mortisai.security.AccountSessions;
import com.mortisai.security.ClientNetwork;
import com.mortisai.security.CurrentUser;
import com.mortisai.summary.ConversationSummaryContextBuilder;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@Service
public class ChatGenerationService {
    private static final Logger log = LoggerFactory.getLogger(ChatGenerationService.class);
    /** How often every active stream is re-authorized and sent a keepalive. */
    static final long HEARTBEAT_SECONDS = 1;

    /**
     * Streams and all deferred work run here. Virtual threads are cheap to park while the
     * provider generates, so concurrency is bounded by {@link GenerationPermits}, not threads.
     */
    private final ExecutorService workers = Executors.newThreadPerTaskExecutor(
            Thread.ofVirtual().name("llm-stream-", 0).factory());
    /** Only schedules; every scheduled action is handed to {@link #workers} and never blocks here. */
    private final ScheduledThreadPoolExecutor timers = new ScheduledThreadPoolExecutor(
            1, Thread.ofPlatform().name("llm-timer-", 0).factory());

    private final AtomicBoolean heartbeatRunning = new AtomicBoolean();
    private final ConcurrentMap<UUID, Session> active = new ConcurrentHashMap<>();
    private final GenerationPermits permits;
    private final LlmProvider provider;
    private final LoreContextBuilder lore;
    private final ConversationSummaryContextBuilder summaries;
    private final MemoryRetrievalService retrieval;
    private final MemoryExtractionWorker memoryWorker;
    private final StateEvaluationWorker stateWorker;
    private final GenerationStore store;
    private final ConversationRepository conversations;
    private final AccountSessions accounts;
    /** Null only in unit tests that wire the service by hand. */
    private final com.mortisai.chatimage.ChatImageService images;

    public ChatGenerationService(
            LlmProvider provider,
            GenerationStore store,
            ConversationRepository conversations,
            MemoryExtractionWorker memoryWorker,
            StateEvaluationWorker stateWorker,
            MemoryRetrievalService retrieval,
            ConversationSummaryContextBuilder summaries,
            LoreContextBuilder lore,
            AccountSessions accounts,
            GenerationLimits limits) {
        this(
                provider,
                store,
                conversations,
                memoryWorker,
                stateWorker,
                retrieval,
                summaries,
                lore,
                accounts,
                limits,
                null);
    }

    @org.springframework.beans.factory.annotation.Autowired
    public ChatGenerationService(
            LlmProvider provider,
            GenerationStore store,
            ConversationRepository conversations,
            MemoryExtractionWorker memoryWorker,
            StateEvaluationWorker stateWorker,
            MemoryRetrievalService retrieval,
            ConversationSummaryContextBuilder summaries,
            LoreContextBuilder lore,
            AccountSessions accounts,
            GenerationLimits limits,
            com.mortisai.chatimage.ChatImageService images) {
        this.images = images;
        this.accounts = accounts;
        this.lore = lore;
        this.summaries = summaries;
        this.retrieval = retrieval;
        this.memoryWorker = memoryWorker;
        this.stateWorker = stateWorker;
        this.provider = provider;
        this.store = store;
        this.conversations = conversations;
        this.permits = new GenerationPermits(limits);
        timers.setRemoveOnCancelPolicy(true);
        timers.scheduleWithFixedDelay(
                () -> dispatch(this::heartbeat), HEARTBEAT_SECONDS, HEARTBEAT_SECONDS, TimeUnit.SECONDS);
    }

    @EventListener(ApplicationReadyEvent.class)
    public void recover() {
        store.recoverInterrupted();
    }

    public SseEmitter start(UUID conversationId, UUID requestId, String content) {
        return start(conversationId, requestId, content, false);
    }

    public SseEmitter start(UUID conversationId, UUID requestId, String content, boolean confession) {
        return start(conversationId, requestId, content, confession, List.of());
    }

    public SseEmitter start(
            UUID conversationId, UUID requestId, String content, boolean confession, List<UUID> imageIds) {
        if (!imageIds.isEmpty() && (images == null || !images.enabled()))
            throw new com.mortisai.chatimage.ChatImagesDisabled();
        if (!conversations.existsByIdAndOwnerId(conversationId, CurrentUser.id()))
            throw new ResourceNotFoundException("Conversation");
        provider.checkConfiguration();
        var s = new Session(conversationId, requestId);
        // A conversation that is already generating is a conflict (409), checked before capacity (429).
        if (active.putIfAbsent(conversationId, s) != null) throw new GenerationFailure("busy");
        try {
            s.permit = permits.acquire(s.actor.id(), s.actor.guest());
        } catch (GenerationCapacityExceeded e) {
            active.remove(conversationId, s);
            throw e;
        }
        s.emitter.onCompletion(s.cancellation::cancel);
        s.emitter.onTimeout(() -> s.stop("timeout"));
        s.emitter.onError(error -> s.stop("cancelled"));
        try {
            workers.execute(
                    ClientNetwork.task(CurrentUser.task(() -> run(s, content, confession, List.copyOf(imageIds)))));
        } catch (RejectedExecutionException e) {
            s.permit.close();
            active.remove(conversationId, s);
            throw new GenerationFailure("busy");
        }
        return s.emitter;
    }

    public void cancel(UUID conversationId, UUID requestId) {
        if (!conversations.existsByIdAndOwnerId(conversationId, CurrentUser.id()))
            throw new ResourceNotFoundException("Conversation");
        requestId = store.key(conversationId, requestId);
        var s = active.get(conversationId);
        if (s != null && s.requestId.equals(requestId)) {
            s.stop("cancelled");
            try {
                s.finished.await(2, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
    }

    private void run(Session s, String content, boolean confession, List<UUID> imageIds) {
        ScheduledFuture<?> deadline = null;
        try {
            accounts.verify(s.actor);
            if (s.cancellation.isCancelled()) return;
            var start = imageIds.isEmpty()
                    ? store.begin(s.conversationId, s.requestId, content, confession)
                    : store.begin(s.conversationId, s.requestId, content, confession, imageIds);
            s.user = start.user();
            String mode = start.assistant() == null
                    ? (start.characterId() == null ? "generic" : "character")
                    : start.assistant().presentation().mode();
            s.send(
                    "started",
                    Map.of(
                            "presentationMode",
                            mode,
                            "conversationId",
                            s.conversationId,
                            "requestId",
                            s.clientRequestId,
                            "userMessageId",
                            s.user.id(),
                            "userMessage",
                            s.user));
            if (start.assistant() != null) {
                s.completeEvent(start.assistant());
                return;
            }
            deadline = timers.schedule(
                    () -> dispatch(() -> s.stop("timeout")), provider.timeoutSeconds(), TimeUnit.SECONDS);
            s.monitored = true;
            var context = summaries.enrich(s.conversationId, s.user, start.context(), start.characterId() != null);
            context = retrieval.retrieve(start.characterId(), content, context, s.cancellation);
            context = lore.enrich(start.characterId(), content, context, s.cancellation);
            if (!s.user.images().isEmpty()) {
                // Read after the begin transaction; only this message's images are sent, never earlier ones.
                var shown = images.forModel(s.conversationId, s.user.id()).stream()
                        .map(i -> new ConversationContextBuilder.ModelImage(i.contentType(), i.bytes()))
                        .toList();
                context = context.withImages(shown, content);
            }
            if (s.cancellation.isCancelled()) throw new GenerationFailure("cancelled");
            var stream = new ReplyPresentationStream(start.characterId() != null);
            String text = provider.generate(
                    context,
                    s.cancellation,
                    part -> s.send(
                            "delta",
                            Map.of(
                                    "conversationId",
                                    s.conversationId,
                                    "requestId",
                                    s.clientRequestId,
                                    "text",
                                    part,
                                    "presentation",
                                    stream.push(part))));
            accounts.verify(s.actor);
            s.complete(text, stream);
        } catch (GenerationFailure e) {
            s.error(e.code());
        } catch (ResourceNotFoundException e) {
            s.error("notFound");
        } catch (RuntimeException e) {
            log.warn("Generation failed with {}", e.getClass().getSimpleName());
            s.error("unexpected");
        } finally {
            s.monitored = false;
            if (deadline != null) deadline.cancel(false);
            s.cancellation.cancel();
            if (s.user != null) {
                try {
                    store.fail(s.conversationId, s.requestId, s.clientCancelled);
                } catch (RuntimeException e) {
                    log.warn(
                            "Generation cleanup could not be recorded ({})",
                            e.getClass().getSimpleName());
                }
            }
            active.remove(s.conversationId, s);
            s.permit.close();
            s.emitter.complete();
            s.finished.countDown();
        }
    }

    /**
     * Re-authorizes every streaming session in one batched check and sends each a keepalive.
     * Revoked or unverifiable sessions are cancelled, as a per-stream {@code verify} would.
     */
    void heartbeat() {
        if (!heartbeatRunning.compareAndSet(false, true)) return;
        try {
            var streaming = active.values().stream().filter(s -> s.monitored).toList();
            if (streaming.isEmpty()) return;
            Set<CurrentUser.Identity> valid;
            try {
                valid = accounts.stillValid(
                        streaming.stream().map(s -> s.actor).distinct().toList());
            } catch (RuntimeException e) {
                log.warn("Stream authorization check failed ({})", e.getClass().getSimpleName());
                valid = Set.of();
            }
            for (var s : streaming) {
                if (valid.contains(s.actor)) s.keepalive();
                else dispatch(() -> s.stop("cancelled"));
            }
        } finally {
            heartbeatRunning.set(false);
        }
    }

    int activeStreams() {
        return permits.total();
    }

    /** Runs {@code task} on a virtual thread; silently dropped once the service is shutting down. */
    private void dispatch(Runnable task) {
        try {
            workers.execute(task);
        } catch (RejectedExecutionException e) {
            log.debug("Generation task dropped during shutdown");
        }
    }

    @PreDestroy
    void close() {
        active.values().forEach(s -> s.stop("cancelled"));
        timers.shutdownNow();
        workers.shutdownNow();
    }

    private class Session {
        final UUID conversationId, requestId, clientRequestId;
        final CurrentUser.Identity actor = CurrentUser.identity();
        final Cancellation cancellation = new Cancellation();
        final SseEmitter emitter = new SseEmitter((provider.timeoutSeconds() + 10L) * 1000);
        final CountDownLatch finished = new CountDownLatch(1);
        final AtomicBoolean keepaliveInFlight = new AtomicBoolean();
        GenerationPermits.Permit permit;
        /** True while the provider phase runs: the heartbeat checks and keeps alive only these. */
        volatile boolean monitored;

        volatile MessageResponse user;
        volatile boolean clientCancelled;
        private boolean terminal;

        Session(UUID conversationId, UUID requestId) {
            this.conversationId = conversationId;
            this.clientRequestId = requestId;
            this.requestId = store.key(conversationId, requestId);
        }

        /** Sends one keepalive on its own virtual thread; a slow client never delays others. */
        void keepalive() {
            if (!keepaliveInFlight.compareAndSet(false, true)) return;
            dispatch(() -> {
                try {
                    emitter.send(SseEmitter.event().comment("keepalive"));
                } catch (IOException | RuntimeException e) {
                    stop("cancelled");
                } finally {
                    keepaliveInFlight.set(false);
                }
            });
        }

        synchronized void send(String event, Object value) {
            if (cancellation.isCancelled() || terminal) throw new GenerationFailure("cancelled");
            try {
                emitter.send(SseEmitter.event().name(event).data(value, MediaType.APPLICATION_JSON));
            } catch (IOException | IllegalStateException e) {
                cancellation.cancel();
                throw new GenerationFailure("cancelled");
            }
        }

        synchronized void completeEvent(MessageResponse assistant) {
            if (terminal) return;
            send(
                    "completed",
                    Map.of(
                            "conversationId",
                            conversationId,
                            "requestId",
                            clientRequestId,
                            "assistantMessageId",
                            assistant.id(),
                            "assistantMessage",
                            assistant));
            terminal = true;
        }

        synchronized void complete(String text, ReplyPresentationStream stream) {
            if (terminal) throw new GenerationFailure("cancelled");
            var assistant = cancellation.ifActive(() -> store.complete(conversationId, requestId, text, stream));
            try {
                // Register any automatic evaluation before the client reads the pending-work flag.
                stateWorker.afterTurn(conversationId);
                completeEvent(assistant);
            } finally {
                memoryWorker.submit(requestId);
            }
        }

        private synchronized boolean claimError(String code) {
            if (terminal) return false;
            terminal = true;
            clientCancelled = "cancelled".equals(code);
            return true;
        }

        void stop(String code) {
            // Publish before waking the worker: its finally block completes the
            // emitter. Run cancellation hooks only after releasing this monitor.
            boolean claimed = false;
            try {
                synchronized (this) {
                    if (!claimError(code)) return;
                    claimed = true;
                    emitError(code);
                }
            } finally {
                if (claimed) {
                    try {
                        cancellation.cancel();
                    } finally {
                        emitter.complete();
                    }
                }
            }
        }

        synchronized void error(String code) {
            if (claimError(code)) emitError(code);
        }

        private void emitError(String code) {
            if (user != null) {
                try {
                    store.fail(conversationId, requestId, "cancelled".equals(code));
                } catch (RuntimeException e) {
                    log.warn(
                            "Could not record generation termination ({})",
                            e.getClass().getSimpleName());
                }
            }
            var data = new LinkedHashMap<String, Object>();
            data.put("conversationId", conversationId);
            data.put("requestId", clientRequestId);
            data.put("code", code);
            data.put("message", "Generation could not be completed.");
            data.put("userPersisted", user != null);
            data.put("userMessageId", user == null ? null : user.id());
            try {
                emitter.send(SseEmitter.event().name("error").data(data, MediaType.APPLICATION_JSON));
            } catch (IOException | IllegalStateException e) {
                log.debug("Generation terminal event could not be delivered");
            }
        }
    }
}
