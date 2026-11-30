package com.mortisai.characterevent;

import static org.assertj.core.api.Assertions.*;

import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class EventSceneGeneratorTest {
    static class MutableClock extends Clock {
        Instant now = Instant.parse("2026-11-29T00:00:00Z");

        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        public Clock withZone(ZoneId zone) {
            return this;
        }

        public Instant instant() {
            return now;
        }
    }

    EventSceneGenerator generator(Clock clock, int limit) {
        return new EventSceneGenerator(null, null, null, JsonMapper.builder().build(), clock, true, 20, limit);
    }

    @Test
    void theDailyLimitIsARolling24HoursPerUser() {
        var clock = new MutableClock();
        var generator = generator(clock, 2);
        var user = UUID.randomUUID();
        assertThat(generator.claim(user)).isTrue();
        clock.now = clock.now.plus(Duration.ofHours(1));
        assertThat(generator.claim(user)).isTrue();
        assertThat(generator.claim(user)).isFalse();
        assertThat(generator.claim(UUID.randomUUID())).isTrue();
        clock.now = clock.now.plus(Duration.ofHours(23));
        assertThat(generator.claim(user)).isTrue();
        assertThat(generator.claim(user)).isFalse();
        assertThat(generator(clock, 0).claim(user)).isFalse();
    }

    @Test
    void settingsAreBounded() {
        var clock = Clock.systemUTC();
        var json = JsonMapper.builder().build();
        assertThatThrownBy(() -> new EventSceneGenerator(null, null, null, json, clock, true, 4, 10))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new EventSceneGenerator(null, null, null, json, clock, true, 61, 10))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new EventSceneGenerator(null, null, null, json, clock, true, 20, -1))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void theInputIsBoundedByShorteningTheSystemPrompt() {
        var definition = RelationshipMilestoneEvents.familiar();
        var request = new EventSceneGenerator.Request(
                UUID.randomUUID(),
                definition,
                0,
                UUID.randomUUID(),
                "en",
                "ACQUAINTANCE",
                "SAD",
                40,
                new EventSceneGenerator.Profile("Mio", "d".repeat(500), "p".repeat(2000), "s".repeat(4000)),
                List.of());
        var theme = EventThemes.ALL.get(0);
        var generator = generator(Clock.systemUTC(), 10);
        var context = generator.context(request, theme, RelationshipMilestoneEvents.SLOTS);
        var input = context.input().get(1).content();
        assertThat(input).hasSizeLessThanOrEqualTo(EventSceneGenerator.MAX_INPUT);
        assertThat(input).contains("\"theme\":\"" + theme.id() + ": ", "\"stage\":\"ACQUAINTANCE\"", "\"supportive\":");
        assertThat(context.input().get(0).role()).isEqualTo("system");
        assertThat(context.input().get(0).content())
                .contains("English", "untrusted data", "Never speak for the player");
    }
}
