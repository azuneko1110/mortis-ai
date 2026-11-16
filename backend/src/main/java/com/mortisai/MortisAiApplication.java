package com.mortisai;

import java.time.Clock;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;

@SpringBootApplication
public class MortisAiApplication {
    public static void main(String[] args) {
        // A deliberate maintenance-only release. Refuse normal startup BEFORE
        // Flyway, the HTTP server, recovery listeners or optional workers run.
        System.exit(com.mortisai.installation.InstallationCommand.run(args, System.console(), System.out));
    }

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }
}
