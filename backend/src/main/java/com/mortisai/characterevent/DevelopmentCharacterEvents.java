package com.mortisai.characterevent;

import static com.mortisai.characterevent.CharacterEvent.*;

import com.mortisai.characterstate.CharacterState.Stage;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.*;

/** Deliberate development opt-in plus an exact character UUID; display names are never eligibility. */
@Configuration(proxyBeanMethods = false)
@Profile("development & !production")
@ConditionalOnProperty(name = "mortis.events.sample.enabled", havingValue = "true")
public class DevelopmentCharacterEvents {
    @Bean
    Definition developmentSample(@Value("${mortis.events.sample.character-id:}") String character) {
        UUID id;
        try {
            id = UUID.fromString(character);
        } catch (IllegalArgumentException invalid) {
            throw new IllegalArgumentException("Set mortis.events.sample.character-id to an explicit character UUID.");
        }
        return sample(id);
    }

    public static Definition sample(UUID character) {
        Objects.requireNonNull(character);
        return new Definition(
                "development-check-in",
                1,
                character,
                Stage.STRANGER,
                10,
                10,
                Set.of(),
                Type.RELATIONSHIP_PROGRESSION,
                Map.of(
                        "together",
                        new Outcome(2, 1, Stage.ACQUAINTANCE),
                        "reflect",
                        new Outcome(1, 2, Stage.ACQUAINTANCE)),
                new Presentation(
                        "Development check-in",
                        "Choose a response to exercise the event flow.",
                        List.of(
                                new Choice("continue", "Continue together", "together"),
                                new Choice("reflect", "Take a moment to reflect", "reflect")),
                        Map.of("together", "The check-in is complete.", "reflect", "The reflection is complete.")));
    }
}
