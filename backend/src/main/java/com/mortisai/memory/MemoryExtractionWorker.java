package com.mortisai.memory;

import jakarta.annotation.PreDestroy;
import java.util.UUID;
import java.util.concurrent.*;
import org.slf4j.*;
import org.springframework.stereotype.Component;

@Component
public class MemoryExtractionWorker {
    private static final Logger log=LoggerFactory.getLogger(MemoryExtractionWorker.class);
    private final MemoryService service;
    private final ThreadPoolExecutor worker=new ThreadPoolExecutor(1,1,0,TimeUnit.SECONDS,new ArrayBlockingQueue<>(8),Thread.ofPlatform().name("memory-extraction-",0).factory());
    public MemoryExtractionWorker(MemoryService service) {this.service=service;}
    public void submit(UUID request) {
        try {worker.execute(()->{try {service.extract(request);}catch(RuntimeException e) {log.warn("Optional memory extraction failed ({})",e.getClass().getSimpleName());}});}
        catch(RejectedExecutionException e) {log.warn("Optional memory extraction skipped: worker unavailable");}
    }
    @PreDestroy void close() {worker.shutdownNow();}
}
