package com.mortisai.installation;

import java.io.Console;
import java.io.PrintStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermission;
import java.util.*;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationState;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/** No application context: no web server, scheduled work, AI providers or cleanup. */
public final class InstallationCommand {
    public static final String APPLICATION_SCHEMA_VERSION = "29";
    private static final Set<String> COMMANDS = Set.of(
            "prepare",
            "bootstrap",
            "backfill",
            "finalize",
            "verify",
            "status",
            "upgrade-security",
            "verify-security",
            "plan-schema",
            "upgrade-schema",
            "verify-schema",
            "verify-release-schema",
            "create-member",
            "reset-password",
            "disable-member",
            "enable-member");
    private static final String[] LOCATIONS = {
        "classpath:db/migration", "classpath:db/ownership-finalization", "classpath:db/authentication"
    };

    private InstallationCommand() {}

    public static int run(String[] arguments, Console console, PrintStream output) {
        try {
            var options = options(arguments);
            String command = options.get("installation-command");
            if (!COMMANDS.contains(command == null ? "" : command)) {
                output.println("A supported installation command is required. See backend/AUTH_PHASE_2B.md.");
                return 2;
            }
            if (!Set.of("status", "verify", "verify-security", "verify-schema", "verify-release-schema", "plan-schema")
                            .contains(command)
                    && !"true".equals(options.get("acknowledge-backup")))
                throw new IllegalArgumentException("Confirm a verified backup with --acknowledge-backup=true.");
            if (options.containsKey("bootstrap-file") && !command.equals("bootstrap"))
                throw new IllegalArgumentException("Secret input is accepted only by bootstrap.");

            var environment = new StandardEnvironment();
            for (var source :
                    new YamlPropertySourceLoader().load("installation", new ClassPathResource("application.yml")))
                environment.getPropertySources().addLast(source);
            String url = environment.getRequiredProperty("spring.datasource.url");
            String database = databaseIdentity(url);
            if (!database.equals(options.get("confirm-database")))
                throw new IllegalArgumentException(
                        "Explicit --confirm-database=HOST:PORT/DATABASE must match the configured PostgreSQL target.");
            var dataSource = new DriverManagerDataSource(
                    url,
                    environment.getRequiredProperty("spring.datasource.username"),
                    environment.getRequiredProperty("spring.datasource.password"));
            var service = new InstallationService(dataSource);
            switch (command) {
                case "prepare" -> flyway(dataSource, "12").migrate();
                case "bootstrap" -> {
                    try (var input = options.containsKey("bootstrap-file")
                            ? secretFile(Path.of(options.get("bootstrap-file")))
                            : interactive(console, "Initial administrator email: ", true)) {
                        service.bootstrap(input.email, input.name, input.password);
                    }
                }
                case "backfill" -> service.backfill();
                case "finalize" -> {
                    service.validate(false);
                    flyway(dataSource, "13").migrate();
                    service.validate(true);
                }
                case "verify" -> {
                    flyway(dataSource, "13").validate();
                    service.validate(true);
                }
                case "upgrade-schema" -> {
                    service.validate(true);
                    flyway(dataSource, APPLICATION_SCHEMA_VERSION).migrate();
                }
                case "plan-schema" -> {
                    printSchemaPlan(dataSource, output);
                    service.validate(true);
                }
                case "verify-release-schema" -> {
                    verifyReleaseMigrations(dataSource);
                    service.validate(true);
                }
                case "verify-schema" -> {
                    flyway(dataSource, APPLICATION_SCHEMA_VERSION).validate();
                    service.validate(true);
                    if (new org.springframework.jdbc.core.JdbcTemplate(dataSource)
                                    .queryForObject(
                                            "SELECT count(*) FROM flyway_schema_history WHERE version=? AND success",
                                            Long.class,
                                            APPLICATION_SCHEMA_VERSION)
                            != 1) throw new IllegalStateException("Application schema upgrade required.");
                }
                case "upgrade-security" -> {
                    service.validate(true);
                    flyway(dataSource, "14").migrate();
                }
                case "verify-security" -> {
                    flyway(dataSource, "14").validate();
                    service.validate(true);
                    if (new org.springframework.jdbc.core.JdbcTemplate(dataSource)
                                    .queryForObject(
                                            "SELECT count(*) FROM flyway_schema_history WHERE version='14' AND success",
                                            Long.class)
                            != 1) throw new IllegalStateException("Security schema upgrade required.");
                }
                case "status" -> {
                    /* Only report the journal, never claim constraint verification. */
                }
                case "create-member", "reset-password", "disable-member", "enable-member" -> {
                    service.validate(true);
                    account(command, new MemberAccounts(dataSource), console);
                }
                default -> throw new IllegalArgumentException("Unsupported maintenance command.");
            }
            output.println("Installation " + command + " succeeded. State: " + service.state()
                    + (command.equals("status") ? " (journal only; run verify)." : "."));
            return 0;
        } catch (AccountFailure error) {
            output.println("Account command failed; nothing was changed. " + error.getMessage());
            return 1;
        } catch (Exception error) {
            // Never render SQL exceptions, arguments, credentials, hashes or content.
            output.println(
                    "Installation command failed. No success is implied; inspect status and follow AUTH_PHASE_2A.md recovery instructions.");
            if (error instanceof IllegalArgumentException || error instanceof IllegalStateException)
                output.println(
                        "Check command options, database confirmation, installation state and protected bootstrap input.");
            return 1;
        }
    }

    private static Flyway readOnlyRelease(DriverManagerDataSource dataSource, String... ignorePatterns) {
        // Apply the read-only setting to every JDBC connection, including Flyway's.
        var properties = new Properties();
        properties.setProperty("options", "-c default_transaction_read_only=on");
        dataSource.setConnectionProperties(properties);
        return Flyway.configure()
                .dataSource(dataSource)
                .locations(LOCATIONS)
                .ignoreMigrationPatterns(ignorePatterns)
                .cleanDisabled(true)
                .load();
    }

    static void verifyReleaseMigrations(DriverManagerDataSource dataSource) {
        var release = readOnlyRelease(dataSource);
        release.validate();
        var info = release.info();
        if (info.current() == null
                || !APPLICATION_SCHEMA_VERSION.equals(
                        info.current().getVersion().toString())
                || Arrays.stream(info.all()).anyMatch(m -> m.getState() != MigrationState.SUCCESS))
            throw new IllegalStateException("Release requires manual schema review.");
    }

    static void printSchemaPlan(DriverManagerDataSource dataSource, PrintStream output) throws java.io.IOException {
        var release = readOnlyRelease(dataSource, "*:pending");
        release.validate();
        var info = release.info();
        var rows = info.all();
        if (info.current() == null || rows.length != Integer.parseInt(APPLICATION_SCHEMA_VERSION))
            throw new IllegalStateException("Expected an initialized database and the complete release history.");
        int current = Integer.parseInt(info.current().getVersion().toString());
        for (int i = 0; i < rows.length; i++) {
            var row = rows[i];
            if (!Integer.toString(i + 1).equals(row.getVersion().toString())
                    || row.getState() != (i < current ? MigrationState.SUCCESS : MigrationState.PENDING))
                throw new IllegalStateException("Unexpected migration history.");
        }
        output.printf("Schema plan: V%d -> V%s%n", current, APPLICATION_SCHEMA_VERSION);
        for (var row : info.pending()) {
            output.println("Pending SQL: " + row.getScript());
            var sql = Arrays.stream(LOCATIONS)
                    .map(location ->
                            new ClassPathResource(location.substring("classpath:".length()) + "/" + row.getScript()))
                    .filter(ClassPathResource::exists)
                    .findFirst()
                    .orElseThrow(() -> new IllegalStateException("Missing packaged SQL."));
            output.println(sql.getContentAsString(StandardCharsets.UTF_8));
        }
        output.println("End schema plan");
    }

    public static Flyway flyway(javax.sql.DataSource dataSource, String target) {
        return Flyway.configure()
                .dataSource(dataSource)
                .locations(LOCATIONS)
                .target(target)
                .cleanDisabled(true)
                .load();
    }

    static Map<String, String> options(String[] arguments) {
        var result = new HashMap<String, String>();
        Set<String> allowed =
                Set.of("installation-command", "confirm-database", "acknowledge-backup", "bootstrap-file");
        for (String argument : arguments) {
            int equals = argument.indexOf('=');
            if (!argument.startsWith("--") || equals < 3)
                throw new IllegalArgumentException("Use named installation options.");
            String name = argument.substring(2, equals);
            if (!allowed.contains(name) || result.putIfAbsent(name, argument.substring(equals + 1)) != null)
                throw new IllegalArgumentException("Unknown or duplicate installation option.");
        }
        return result;
    }

    static String databaseIdentity(String url) {
        if (!url.startsWith("jdbc:postgresql://"))
            throw new IllegalArgumentException("Use an explicit PostgreSQL host URL.");
        var uri = java.net.URI.create(url.substring(5));
        if (uri.getHost() == null
                || uri.getUserInfo() != null
                || uri.getQuery() != null
                || uri.getFragment() != null
                || uri.getPath() == null
                || uri.getPath().length() < 2)
            throw new IllegalArgumentException(
                    "Use PostgreSQL connection properties without embedded credentials or URL options.");
        return uri.getHost() + ":" + (uri.getPort() < 0 ? 5432 : uri.getPort()) + uri.getPath();
    }

    /** Carries only the fixed validation text of {@link MemberAccounts}, never an entered value. */
    private static final class AccountFailure extends RuntimeException {
        AccountFailure(RuntimeException cause) {
            super(cause.getMessage(), cause);
        }
    }

    /** Account details are only ever typed at a prompt, so none reach arguments or shell history. */
    private static void account(String command, MemberAccounts accounts, Console console) {
        try {
            if (console == null) throw new IllegalStateException("Account commands require a terminal.");
            switch (command) {
                case "create-member" -> {
                    try (var input = interactive(console, "Member email: ", true)) {
                        accounts.create(input.email, input.name, input.password);
                    }
                }
                case "reset-password" -> {
                    try (var input = interactive(console, "Account email: ", false)) {
                        accounts.resetPassword(input.email, input.password);
                    }
                }
                default -> accounts.setActive(console.readLine("Member email: "), command.equals("enable-member"));
            }
        } catch (IllegalArgumentException | IllegalStateException error) {
            throw new AccountFailure(error);
        }
    }

    private static BootstrapInput interactive(Console console, String emailPrompt, boolean named) {
        if (console == null) throw new IllegalStateException("A terminal or protected bootstrap file is required.");
        String email = console.readLine(emailPrompt);
        String name = named ? console.readLine("Display name: ") : null;
        char[] password = console.readPassword("Password (15–1024 characters): ");
        char[] confirmation = console.readPassword("Confirm password: ");
        try {
            if (password == null || !Arrays.equals(password, confirmation))
                throw new IllegalArgumentException("Password confirmation failed.");
            return new BootstrapInput(email, name, password);
        } catch (RuntimeException error) {
            if (password != null) Arrays.fill(password, '\0');
            throw error;
        } finally {
            if (confirmation != null) Arrays.fill(confirmation, '\0');
        }
    }

    static BootstrapInput secretFile(Path path) throws java.io.IOException {
        var parent = Files.readAttributes(
                path.toAbsolutePath().getParent(),
                java.nio.file.attribute.PosixFileAttributes.class,
                LinkOption.NOFOLLOW_LINKS);
        var attributes = Files.readAttributes(
                path, java.nio.file.attribute.PosixFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
        var forbidden = EnumSet.of(
                PosixFilePermission.GROUP_READ,
                PosixFilePermission.GROUP_WRITE,
                PosixFilePermission.GROUP_EXECUTE,
                PosixFilePermission.OTHERS_READ,
                PosixFilePermission.OTHERS_WRITE,
                PosixFilePermission.OTHERS_EXECUTE,
                PosixFilePermission.OWNER_EXECUTE);
        var owner = path.getFileSystem()
                .getUserPrincipalLookupService()
                .lookupPrincipalByName(System.getProperty("user.name"));
        if (!parent.isDirectory()
                || !parent.owner().equals(owner)
                || parent.permissions().contains(PosixFilePermission.GROUP_WRITE)
                || parent.permissions().contains(PosixFilePermission.OTHERS_WRITE))
            throw new IllegalArgumentException("Use an operator-owned directory that other users cannot modify.");
        if (!attributes.isRegularFile()
                || !attributes.owner().equals(owner)
                || !Collections.disjoint(attributes.permissions(), forbidden))
            throw new IllegalArgumentException(
                    "Bootstrap input must be a private regular file owned by the current operator (0600 or 0400).");
        byte[] bytes = new byte[16385];
        try (var channel = Files.newByteChannel(path, StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS)) {
            if (!Objects.equals(
                    attributes.fileKey(),
                    Files.readAttributes(
                                    path, java.nio.file.attribute.PosixFileAttributes.class, LinkOption.NOFOLLOW_LINKS)
                            .fileKey())) throw new IllegalArgumentException("Bootstrap input changed.");
            var buffer = ByteBuffer.wrap(bytes);
            while (buffer.hasRemaining() && channel.read(buffer) != -1) {}
            if (buffer.position() > 16384) throw new IllegalArgumentException("Bootstrap input is too large.");
            String[] lines = StandardCharsets.UTF_8
                    .newDecoder()
                    .decode(ByteBuffer.wrap(bytes, 0, buffer.position()))
                    .toString()
                    .split("\\r?\\n", -1);
            if (lines.length == 4 && lines[3].isEmpty()) lines = Arrays.copyOf(lines, 3);
            if (lines.length != 3)
                throw new IllegalArgumentException(
                        "Bootstrap file requires exactly email, display name and password on three lines.");
            return new BootstrapInput(lines[0], lines[1], lines[2].toCharArray());
        } finally {
            Arrays.fill(bytes, (byte) 0);
        }
    }

    static final class BootstrapInput implements AutoCloseable {
        final String email, name;
        final char[] password;

        BootstrapInput(String email, String name, char[] password) {
            this.email = email;
            this.name = name;
            this.password = password;
        }

        @Override
        public void close() {
            Arrays.fill(password, '\0');
        }

        @Override
        public String toString() {
            return "BootstrapInput[redacted]";
        }
    }
}
