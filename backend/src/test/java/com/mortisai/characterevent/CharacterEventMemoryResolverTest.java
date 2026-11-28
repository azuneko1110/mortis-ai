package com.mortisai.characterevent;

import static com.mortisai.characterevent.CharacterEventMemoryResolver.format;
import static org.assertj.core.api.Assertions.assertThat;

import com.mortisai.characterevent.CharacterEventMemoryResolver.Memory;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;

class CharacterEventMemoryResolverTest {
    @Test
    void selectsRecentCompletionsWithStableEventIdTieBreaks() {
        var older = Instant.EPOCH;
        var recent = older.plusSeconds(1);
        var a = new Memory("a", recent, "First.");
        var b = new Memory("b", recent, "Second.");
        var c = new Memory("c", older, "Third.");
        var d = new Memory("d", older, "Fourth.");
        assertThat(format(List.of(d, c, b, a)))
                .isEqualTo("Verified shared experiences\n- First.\n- Second.\n- Third.")
                .isEqualTo(format(List.of(a, b, c, d)));
    }

    @Test
    void enforcesCharacterBudgetAtWholeSummaryBoundariesIncludingTheHeading() {
        String heading = "Verified shared experiences\n- ";
        String summary = "x".repeat(CharacterEventMemoryResolver.MAX_CHARACTERS - heading.length());
        var a = new Memory("a", Instant.EPOCH, summary);
        var b = new Memory("b", Instant.EPOCH, "Extra.");
        assertThat(format(List.of(a, b))).isEqualTo(heading + summary);
        assertThat(format(List.of(new Memory("a", Instant.EPOCH, summary + "x"))))
                .isEmpty();
        assertThat(format(List.of())).isEmpty();
    }
}
