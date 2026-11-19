package com.mortisai;

import com.mortisai.installation.*;
import java.net.*;
import java.net.http.*;
import java.nio.file.*;
import java.time.Duration;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;
import static org.assertj.core.api.Assertions.*;

@Testcontainers
class RuntimeStartupIT {
    @Container static final PostgreSQLContainer postgres=new PostgreSQLContainer(org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie").asCompatibleSubstituteFor("postgres"));
    @TempDir Path directory;
    Process start(Path output,int port,String... args)throws Exception {
        var command=new java.util.ArrayList<>(java.util.List.of(Path.of(System.getProperty("java.home"),"bin","java").toString(),"-jar","target/mortis-ai-backend-0.0.1-SNAPSHOT.jar"));command.addAll(java.util.List.of(args));
        var process=new ProcessBuilder(command).redirectErrorStream(true).redirectOutput(output.toFile());
        process.environment().put("SPRING_DATASOURCE_URL",postgres.getJdbcUrl());process.environment().put("SPRING_DATASOURCE_USERNAME",postgres.getUsername());process.environment().put("SPRING_DATASOURCE_PASSWORD",postgres.getPassword());
        process.environment().put("APP_HOST","127.0.0.1");process.environment().put("APP_PORT",Integer.toString(port));process.environment().put("SESSION_COOKIE_SECURE","true");
        process.environment().put("PORTRAIT_STORAGE_DIR",directory.resolve("portraits").toString());
        for(String key:java.util.List.of("OPENAI_API_KEY","XAI_API_KEY","EMBEDDING_API_KEY"))process.environment().put(key,"");
        process.environment().put("MEMORY_SEMANTIC_ENABLED","false");
        return process.start();
    }
    @Test void productionEntryPointRequiresCompletedMigrationsAndEnabledSecurity()throws Exception {
        Path incomplete=directory.resolve("incomplete.log");var failed=start(incomplete,0);
        try{assertThat(failed.waitFor(20,TimeUnit.SECONDS)).isTrue();assertThat(failed.exitValue()).isNotZero();assertThat(Files.readString(incomplete)).doesNotContain("Tomcat started");}
        finally{failed.destroyForcibly();}
        var ds=new DriverManagerDataSource(postgres.getJdbcUrl(),postgres.getUsername(),postgres.getPassword());
        InstallationCommand.flyway(ds,"12").migrate();var install=new InstallationService(ds);install.bootstrap("operator@example.test","Operator","disposable-test-passphrase".toCharArray());install.backfill();InstallationCommand.flyway(ds,"16").migrate();
        Path oldSchema=directory.resolve("old-schema.log");var outdated=start(oldSchema,0);
        try{assertThat(outdated.waitFor(20,TimeUnit.SECONDS)).isTrue();assertThat(outdated.exitValue()).isNotZero();assertThat(Files.readString(oldSchema)).doesNotContain("Tomcat started");}finally{outdated.destroyForcibly();}
        InstallationCommand.flyway(ds,InstallationCommand.APPLICATION_SCHEMA_VERSION).migrate();
        Path disabled=directory.resolve("disabled-flyway.log");var unsafe=start(disabled,0,"--spring.flyway.enabled=false");
        try{assertThat(unsafe.waitFor(20,TimeUnit.SECONDS)).isTrue();assertThat(unsafe.exitValue()).isNotZero();assertThat(Files.readString(disabled)).doesNotContain("Tomcat started");}finally{unsafe.destroyForcibly();}
        int port;try(var socket=new java.net.ServerSocket(0)){port=socket.getLocalPort();}
        Path ready=Path.of("target","failsafe-reports","runtime-startup-ready.log");
        Files.createDirectories(ready.getParent());var server=start(ready,port);
        try {
            var client=HttpClient.newHttpClient();var url="http://127.0.0.1:"+port;
            HttpResponse<String> csrf=null;
            // Packaged JVM startup can exceed ten seconds on shared CI runners.
            long deadline=System.nanoTime()+Duration.ofSeconds(60).toNanos();
            while(System.nanoTime()<deadline){
                if(!server.isAlive())throw new AssertionError("Packaged runtime exited with code "+server.exitValue()+"; inspect "+ready);
                try{csrf=client.send(HttpRequest.newBuilder(URI.create(url+"/api/auth/csrf")).timeout(Duration.ofSeconds(1)).GET().build(),HttpResponse.BodyHandlers.ofString());if(csrf.statusCode()==200)break;}catch(java.io.IOException ignored){}
                Thread.sleep(100);
            }
            assertThat(csrf).as("Packaged runtime did not respond within 60 seconds; inspect %s",ready).isNotNull();
            assertThat(csrf.statusCode()).as("Packaged runtime did not become ready within 60 seconds; inspect %s",ready).isEqualTo(200);
            assertThat(csrf.headers().allValues("Set-Cookie").toString()).contains("Secure","HttpOnly","SameSite=Lax");
            assertThat(Files.readString(ready)).doesNotContain("Using generated security password");
            assertThat(client.send(HttpRequest.newBuilder(URI.create(url+"/api/v1/characters")).GET().build(),HttpResponse.BodyHandlers.ofString()).statusCode()).isEqualTo(401);
        }finally{server.destroy();if(!server.waitFor(5,TimeUnit.SECONDS))server.destroyForcibly();}
    }
}
