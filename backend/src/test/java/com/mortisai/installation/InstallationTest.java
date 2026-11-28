package com.mortisai.installation;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.user.UserIdentity;
import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.Arrays;
import java.util.Locale;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class InstallationTest {
    @TempDir
    Path directory;

    @Test
    void emailNormalizationIsLocaleIndependentAndDoesNotTransformProviders() {
        Locale previous = Locale.getDefault();
        try {
            Locale.setDefault(Locale.forLanguageTag("tr-TR"));
            assertThat(UserIdentity.normalizeEmail("  First.Last+INVITE@Example.COM  "))
                    .isEqualTo("first.last+invite@example.com");
        } finally {
            Locale.setDefault(previous);
        }
        for (String invalid : Arrays.asList(
                null,
                "",
                " ",
                "a@",
                "a@@example.com",
                "a b@example.com",
                "a@example",
                ".a@example.com",
                "a..b@example.com",
                "a@-host.com",
                "a@例子.com"))
            assertThatThrownBy(() -> UserIdentity.normalizeEmail(invalid)).isInstanceOf(IllegalArgumentException.class);
        assertThat(UserIdentity.email("  Name@Example.com ")).isEqualTo("Name@Example.com");
    }

    @Test
    void hashesAreSaltedArgon2idAndNeverPlaintext() {
        var encoder = InstallationPasswords.encoder();
        var password = InstallationPasswords.validated("test-only long passphrase".toCharArray());
        String first = encoder.encode(password), second = encoder.encode(password);
        assertThat(first)
                .startsWith("{argon2}$argon2id$v=19$m=19456,t=2,p=1$")
                .isNotEqualTo(second)
                .doesNotContain(password);
        assertThat(encoder.matches(password, first)).isTrue();
        assertThat(encoder.matches("wrong password", first)).isFalse();
        assertThatThrownBy(() -> InstallationPasswords.validated("short".toCharArray()))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void maintenanceParserRejectsMissingCommandsAndPasswordArgumentsBeforeDatabaseAccess() {
        var bytes = new ByteArrayOutputStream();
        var output = new PrintStream(bytes);
        assertThat(InstallationCommand.run(new String[0], null, output)).isEqualTo(2);
        assertThat(bytes.toString()).contains("supported installation command is required");
        bytes.reset();
        assertThat(InstallationCommand.run(new String[] {"--password=DO-NOT-PRINT-THIS"}, null, output))
                .isEqualTo(1);
        assertThat(bytes.toString()).doesNotContain("DO-NOT-PRINT-THIS");
        assertThatThrownBy(() -> InstallationCommand.options(
                        new String[] {"--installation-command=status", "--installation-command=prepare"}))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void secretInputRequiresPrivateRegularFilesAndIsRedactedAndCleared() throws Exception {
        Path file = directory.resolve("bootstrap-input");
        Files.writeString(file, "operator@example.test\nOperator\ntest-only long passphrase\n");
        Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rw-------"));
        var input = InstallationCommand.secretFile(file);
        assertThat(input.toString()).isEqualTo("BootstrapInput[redacted]");
        input.close();
        assertThat(input.password).containsOnly('\0');
        Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rw-r--r--"));
        assertThatThrownBy(() -> InstallationCommand.secretFile(file)).isInstanceOf(IllegalArgumentException.class);
        Path link = directory.resolve("link");
        Files.createSymbolicLink(link, file);
        assertThatThrownBy(() -> InstallationCommand.secretFile(link)).isInstanceOf(IllegalArgumentException.class);
        Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rw-------"));
        Files.setPosixFilePermissions(directory, PosixFilePermissions.fromString("rwxrwx---"));
        assertThatThrownBy(() -> InstallationCommand.secretFile(file)).isInstanceOf(IllegalArgumentException.class);
        Files.setPosixFilePermissions(directory, PosixFilePermissions.fromString("rwx------"));
    }

    @Test
    void databaseConfirmationIsExplicitAndCredentialFree() {
        assertThat(InstallationCommand.databaseIdentity("jdbc:postgresql://127.0.0.1:5439/disposable"))
                .isEqualTo("127.0.0.1:5439/disposable");
        assertThatThrownBy(() -> InstallationCommand.databaseIdentity("jdbc:postgresql://user:password@localhost/db"))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
