package com.mortisai.generation;

import com.mortisai.common.exception.ResourceNotFoundException;
import com.mortisai.conversation.ConversationRepository;
import com.mortisai.message.ReplyPresentationStream;
import com.mortisai.message.dto.MessageResponse;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.util.*;
import java.util.concurrent.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@Service
public class ChatGenerationService {
    private final com.mortisai.security.AccountSessions accounts;
    private static final Logger log = LoggerFactory.getLogger(ChatGenerationService.class);
    private final ThreadPoolExecutor workers = new ThreadPoolExecutor(
            4,
            4,
            0,
            TimeUnit.SECONDS,
            new SynchronousQueue<>(),
            Thread.ofPlatform().name("llm-stream-", 0).factory());
    private final ScheduledThreadPoolExecutor timers = new ScheduledThreadPoolExecutor(
            1, Thread.ofPlatform().name("llm-timeout-", 0).factory());
    private final ConcurrentMap<UUID, Session> active = new ConcurrentHashMap<>();
    private final LlmProvider provider;
    private final com.mortisai.lore.LoreContextBuilder lore;
    private final com.mortisai.summary.ConversationSummaryContextBuilder summaries;
    private final com.mortisai.memory.MemoryRetrievalService retrieval;
    private final com.mortisai.memory.MemoryExtractionWorker memoryWorker;
    private final GenerationStore store;
    private final ConversationRepository conversations;

    public ChatGenerationService(
            LlmProvider provider,
            GenerationStore store,
            ConversationRepository conversations,
            com.mortisai.memory.MemoryExtractionWorker memoryWorker,
            com.mortisai.memory.MemoryRetrievalService retrieval,
            com.mortisai.summary.ConversationSummaryContextBuilder summaries,
            com.mortisai.lore.LoreContextBuilder lore,
            com.mortisai.security.AccountSessions accounts) {
        this.accounts = accounts;
        this.lore = lore;
        this.summaries = summaries;
        this.retrieval = retrieval;
        this.memoryWorker = memoryWorker;
        this.provider = provider;
        this.store = store;
        this.conversations = conversations;
        timers.setRemoveOnCancelPolicy(true);
    }

    @EventListener(ApplicationReadyEvent.class)
    public void recover() {
        store.recoverInterrupted();
    }

    public SseEmitter start(UUID conversationId, UUID requestId, String content) {
        if (!conversations.existsByIdAndOwnerId(conversationId, com.mortisai.security.CurrentUser.id()))
            throw new ResourceNotFoundException("Conversation");
        provider.checkConfiguration();
        var s = new Session(conversationId, requestId);
        if (active.putIfAbsent(conversationId, s) != null) throw new GenerationFailure("busy");
        s.emitter.onCompletion(s.cancellation::cancel);
        s.emitter.onTimeout(() -> s.stop("timeout"));
        s.emitter.onError(error -> s.stop("cancelled"));
        try {
            workers.execute(com.mortisai.security.CurrentUser.task(() -> run(s, content)));
        } catch (RejectedExecutionException e) {
            active.remove(conversationId, s);
            throw new GenerationFailure("busy");
        }
        return s.emitter;
    }

    public void cancel(UUID conversationId, UUID requestId) {
        if (!conversations.existsByIdAndOwnerId(conversationId, com.mortisai.security.CurrentUser.id()))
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

    private void run(Session s, String content) {
        ScheduledFuture<?> deadline = null, heartbeat = null;
        try {
            accounts.verify(s.actor);
            if (s.cancellation.isCancelled()) return;
            var start = store.begin(s.conversationId, s.requestId, content);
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
            deadline = timers.schedule(() -> s.stop("timeout"), provider.timeoutSeconds(), TimeUnit.SECONDS);
            heartbeat = timers.scheduleAtFixedRate(
                    () -> {
                        try {
                            accounts.verify(s.actor);
                            s.emitter.send(SseEmitter.event().comment("keepalive"));
                        } catch (IOException | RuntimeException e) {
                            s.stop("cancelled");
                        }
                    },
                    1,
                    1,
                    TimeUnit.SECONDS);
            var context = summaries.enrich(s.conversationId, s.user, start.context(), start.characterId() != null);
            context = retrieval.retrieve(start.characterId(), content, context, s.cancellation);
            context = lore.enrich(start.characterId(), content, context, s.cancellation);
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
            if (deadline != null) deadline.cancel(false);
            if (heartbeat != null) heartbeat.cancel(false);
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
            s.emitter.complete();
            s.finished.countDown();
        }
    }

    @PreDestroy
    void close() {
        active.values().forEach(s -> s.stop("cancelled"));
        workers.shutdownNow();
        timers.shutdownNow();
    }

    private class Session {
        final UUID conversationId, requestId, clientRequestId;
        final com.mortisai.security.CurrentUser.Identity actor = com.mortisai.security.CurrentUser.identity();
        final Cancellation cancellation = new Cancellation();
        final SseEmitter emitter = new SseEmitter((provider.timeoutSeconds() + 10L) * 1000);
        final CountDownLatch finished = new CountDownLatch(1);
        volatile MessageResponse user;
        volatile boolean clientCancelled;
        private boolean terminal;

        Session(UUID conversationId, UUID requestId) {
            this.conversationId = conversationId;
            this.clientRequestId = requestId;
            this.requestId = store.key(conversationId, requestId);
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
