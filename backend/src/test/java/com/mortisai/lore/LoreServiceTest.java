package com.mortisai.lore;

import static com.mortisai.lore.Lore.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.mortisai.common.exception.*;
import java.time.Clock;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.json.JsonMapper;

@org.junit.jupiter.api.extension.ExtendWith(com.mortisai.security.UnitIdentity.class)
class LoreServiceTest {
    @Test
    void normalizationDeduplicatesCaseUnicodeAndWhitespaceAndDefaults() {
        var normalized = LoreService.normalize(new Input(
                " Band ",
                " Background ",
                List.of("  CRYCHIC ", "crychic", "ＣＲＹＣＨＩＣ", "quiet   library"),
                null,
                null,
                null,
                null,
                null,
                null));
        assertThat(normalized.keywords()).containsExactly("CRYCHIC", "quiet library");
        assertThat(normalized.name()).isEqualTo("Band");
        assertThat(normalized.priority()).isEqualTo(50);
        assertThat(normalized.enabled()).isTrue();
        assertThat(normalized.category()).isEqualTo(Category.OTHER);
    }

    @Test
    void keywordRequirementsAndBoundsAreEnforcedWithoutRegexExecution() {
        var valid = new Input("Name", "Text", List.of(), null, null, Mode.ALWAYS, 0, false, null);
        assertThat(LoreService.normalize(valid).keywords()).isEmpty();
        for (var invalid : List.of(
                new Input("", "Text", List.of("band"), null, null, null, null, null, null),
                new Input("Name", "x".repeat(8001), List.of("band"), null, null, null, null, null, null),
                new Input("Name", "Text", List.of(), null, null, Mode.KEYWORD, null, null, null),
                new Input("Name", "Text", List.of(" "), null, null, null, null, null, null),
                new Input("Name", "Text", List.of("x".repeat(101)), null, null, null, null, null, null),
                new Input("Name", "Text", Collections.nCopies(21, "band"), null, null, null, null, null, null),
                new Input("Name", "Text\0", List.of("band"), null, null, null, null, null, null),
                new Input("Name", "Text", List.of("band"), null, null, null, 101, null, null)))
            assertThatThrownBy(() -> LoreService.normalize(invalid)).isInstanceOf(InvalidReferenceException.class);
    }

    @Test
    void missingCharacterCannotReadCreateOrDeleteAnotherEntry() {
        var service =
                new LoreService(mock(JdbcTemplate.class), JsonMapper.builder().build(), Clock.systemUTC());
        UUID c = UUID.randomUUID(), id = UUID.randomUUID();
        assertThatThrownBy(() -> service.list(c)).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> service.get(c, id)).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> service.create(
                        c, new Input("Name", "Text", List.of(), null, null, Mode.ALWAYS, null, null, null)))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> service.delete(c, id, 0)).isInstanceOf(ResourceNotFoundException.class);
    }
}
