package com.mortisai.portrait;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/portraits")
public class PortraitRecoveryController {
    private final PortraitCleanup cleanup;

    public PortraitRecoveryController(PortraitCleanup cleanup) {
        this.cleanup = cleanup;
    }

    @PostMapping("/cleanup")
    public Portraits.CleanupResult recover() {
        return cleanup.run();
    }
}
