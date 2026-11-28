package com.mortisai.character;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.legacyimport.LegacySnapshot.LegacyCharacter;
import jakarta.validation.Validation;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;

class ExampleDialogueTest {
    private CharacterRequest request(List<ExampleDialogue> examples) {
        return new CharacterRequest("Name", "", null, "", "", null, null, null, null, examples);
    }

    @Test
    void validatesNestedPairsCountLengthAndOptionalDefaults() {
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            var validator = factory.getValidator();
            assertThat(validator.validate(request(null))).isEmpty();
            assertThat(validator.validate(request(List.of()))).isEmpty();
            assertThat(validator.validate(
                            request(Collections.nCopies(10, new ExampleDialogue("x".repeat(1000), "y".repeat(1000))))))
                    .isEmpty();
            for (var invalid : List.of(
                    new ExampleDialogue(" \n ", "answer"),
                    new ExampleDialogue("user", null),
                    new ExampleDialogue("x".repeat(1001), "a"),
                    new ExampleDialogue("u", "a".repeat(1001)),
                    new ExampleDialogue("u\0", "a"))) {
                assertThat(validator.validate(request(List.of(invalid)))).isNotEmpty();
            }
            assertThat(validator.validate(request(Collections.nCopies(11, new ExampleDialogue("u", "a")))))
                    .isNotEmpty();
            assertThat(validator.validate(request(Arrays.asList((ExampleDialogue) null))))
                    .isNotEmpty();
        }
        assertThat(new ExampleDialogue("  你好  ", "\nHello\n")).isEqualTo(new ExampleDialogue("你好", "Hello"));
    }

    @Test
    void oldLegacyReceiptCanonicalJsonRemainsUnchangedWhenExamplesAreAbsent() {
        var at = Instant.parse("2026-11-13T12:00:00Z");
        var old = new LegacyCharacter("old", "Name", "", null, "", "", at, at);
        var json = new tools.jackson.databind.json.JsonMapper();
        assertThat(json.readTree(json.writeValueAsString(old)).has("exampleDialogues"))
                .isFalse();
        var extended =
                new LegacyCharacter("old", "Name", "", null, "", "", at, at, List.of(new ExampleDialogue("u", "a")));
        assertThat(json.readTree(json.writeValueAsString(extended))
                        .path("exampleDialogues")
                        .size())
                .isEqualTo(1);
    }
}
