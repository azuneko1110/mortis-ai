package com.mortisai;

import java.time.Clock;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;

@SpringBootApplication
public class MortisAiApplication {
    public static void main(String[] args) {
        if (java.util.Arrays.stream(args)
                .anyMatch(a -> a.startsWith("--installation-")
                        || a.startsWith("--confirm-database")
                        || a.startsWith("--bootstrap-file")
                        || a.startsWith("--acknowledge-backup")
                        || a.startsWith("--password"))) {
            System.exit(com.mortisai.installation.InstallationCommand.run(args, System.console(), System.out));
        } else {
            org.springframework.boot.SpringApplication.run(MortisAiApplication.class, args);
        }
    }

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }
}
