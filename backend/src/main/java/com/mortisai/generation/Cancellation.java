package com.mortisai.generation;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Supplier;

// Coordinates cancellation with the final database commit: whichever acquires
// this monitor first wins. A completed commit is never described as discarded.
public final class Cancellation {
    private volatile boolean cancelled;
    private final List<Runnable> hooks = new ArrayList<>();

    public synchronized void onCancel(Runnable hook) {
        if (cancelled) hook.run();
        else hooks.add(hook);
    }

    public void cancel() {
        List<Runnable> cleanup;
        synchronized (this) {
            if (cancelled) return;
            cancelled = true;
            cleanup = List.copyOf(hooks);
            hooks.clear();
        }
        cleanup.forEach(Runnable::run);
    }

    public boolean isCancelled() {
        return cancelled;
    }

    public synchronized <T> T ifActive(Supplier<T> work) {
        if (cancelled) throw new GenerationFailure("cancelled");
        return work.get();
    }
}
