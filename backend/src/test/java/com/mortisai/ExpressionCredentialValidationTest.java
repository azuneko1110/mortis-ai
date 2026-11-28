package com.mortisai;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.mortisai.generation.ObservedExpressionProvider;
import com.mortisai.generation.XaiSettings;
import java.util.stream.Stream;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.*;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

@ExtendWith(OutputCaptureExtension.class)
class ExpressionCredentialValidationTest {
    private static final String SYNTHETIC = "xai-SYNTHETIC_CREDENTIAL_DO_NOT_DISCLOSE";

    static Stream<Arguments> invalidCredentials() {
        var basics = Stream.of(
                Arguments.of("missing", null),
                Arguments.of("empty", ""),
                Arguments.of("missingPrefix", "SYNTHETIC_CREDENTIAL_DO_NOT_DISCLOSE"),
                Arguments.of("wrongPrefixCase", "XAI-SYNTHETIC_CREDENTIAL_DO_NOT_DISCLOSE"),
                Arguments.of("prefixOnly", "xai-"),
                Arguments.of("leadingSpace", " " + SYNTHETIC),
                Arguments.of("trailingSpace", SYNTHETIC + " "),
                Arguments.of("internalSpace", SYNTHETIC + " INTERNAL"));
        // Every ASCII control, including NUL, tab, LF, VT, FF, CR and DEL.
        var controls = java.util.stream.IntStream.concat(
                        java.util.stream.IntStream.range(0, 32), java.util.stream.IntStream.of(127))
                .mapToObj(value -> Arguments.of("asciiControl-" + value, SYNTHETIC + (char) value + "SUFFIX"));
        var unicode = java.util.stream.IntStream.of(0x85, 0xa0, 0x2009, 0x200b, 0x2028, 0x2029, 0x3000, 0x4e2d, 0x1f600)
                .mapToObj(value -> Arguments.of(
                        "nonAscii-" + Integer.toHexString(value), SYNTHETIC + new String(Character.toChars(value))));
        return Stream.concat(Stream.concat(basics, controls), unicode);
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("invalidCredentials")
    void invalidInputCannotConstructAProviderOrDispatchAndIsNeverDisclosed(
            String label, String key, CapturedOutput output) {
        // Construction interception prevents any network even if validation regresses;
        // the empty construction list proves rejection precedes provider/client creation.
        try (var providers = mockConstruction(ObservedExpressionProvider.class)) {
            assertThatIllegalArgumentException()
                    .isThrownBy(() -> ApprovedExpressionEvaluation.providerForCredential(key))
                    .withMessage("Invalid dedicated non-production evaluation credential");
            assertThat(providers.constructed()).isEmpty();
        }
        assertThat(output.getAll()).doesNotContain("SYNTHETIC_CREDENTIAL_DO_NOT_DISCLOSE");
    }

    static Stream<Arguments> validCredentials() {
        return Stream.of(
                Arguments.of("simple", SYNTHETIC),
                Arguments.of("printableAsciiPunctuation", "xai-SYNTHETIC_0123456789-+=.!"));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("validCredentials")
    void validSyntheticInputIsPassedUnmodifiedWithoutDispatchOrDisclosure(
            String label, String key, CapturedOutput output) {
        try (var providers = mockConstruction(ObservedExpressionProvider.class, (provider, context) -> {
            var settings = (XaiSettings) context.arguments().getFirst();
            // Assert identity as a boolean so assertion reports never print the credential.
            assertThat(settings.apiKey == key)
                    .as("Credential is passed unchanged")
                    .isTrue();
            assertThat(settings.model).isEqualTo("grok-4.7");
            assertThat(settings.baseUrl).isEqualTo("https://api.x.ai/v1");
            assertThat(settings.outputTokens).isEqualTo(1024);
            assertThat(settings.timeoutSeconds).isEqualTo(120);
        })) {
            var provider = ApprovedExpressionEvaluation.providerForCredential(key);
            assertThat(providers.constructed()).hasSize(1).containsExactly(provider);
            verifyNoInteractions(provider);
        }
        assertThat(output.getAll()).doesNotContain(key);
    }
}
