package com.mortisai.generation;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.message.MessageRole;
import com.mortisai.message.dto.MessageImage;
import com.mortisai.message.dto.MessageResponse;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class ImageContextTest {
    private final JsonMapper json = JsonMapper.builder().build();
    private final ConversationContextBuilder.ModelImage jpeg =
            new ConversationContextBuilder.ModelImage("image/jpeg", new byte[] {1, 2, 3});

    private static MessageResponse user(String text, int images) {
        var message = new MessageResponse(UUID.randomUUID(), UUID.randomUUID(), MessageRole.USER, text, Instant.EPOCH);
        var attached = new ArrayList<MessageImage>();
        for (int i = 0; i < images; i++) attached.add(new MessageImage(UUID.randomUUID(), "image/jpeg", 10, 10));
        return message.withImages(attached);
    }

    @Test
    void earlierImagesBecomeTextPlaceholdersAndImageOnlyTurnsAreNeverEmpty() {
        assertThat(ConversationContextBuilder.userText("Hi", 0)).isEqualTo("Hi");
        assertThat(ConversationContextBuilder.userText("", 0))
                .isEqualTo("[The user shared an image here; it is no longer shown.]");
        assertThat(ConversationContextBuilder.userText("Look", 2))
                .isEqualTo("[The user shared 2 images here; they are no longer shown.]\nLook");
        assertThat(ConversationContextBuilder.currentText("", 1)).isEqualTo("[The user sent an image without text.]");
        assertThat(ConversationContextBuilder.currentText("", 3)).isEqualTo("[The user sent 3 images without text.]");
        assertThat(ConversationContextBuilder.currentText("Look", 3)).isEqualTo("Look");
    }

    @Test
    void historyCarriesPlaceholdersAndOnlyTheCurrentTurnGetsImages() {
        var builder = new ConversationContextBuilder(
                new LlmSettings("", "gpt-4.1-mini", "https://api.openai.com/v1", 60, 20, 32000, 1024));
        var history = List.of(
                user("", 1),
                new MessageResponse(
                        UUID.randomUUID(), UUID.randomUUID(), MessageRole.ASSISTANT, "Cute!", Instant.EPOCH),
                user("", 1));
        var context = builder.build(null, history);
        var turns = context.input();
        assertThat(turns.get(turns.size() - 3).content())
                .isEqualTo("[The user shared an image here; it is no longer shown.]");
        assertThat(turns.stream().allMatch(t -> t.images().isEmpty())).isTrue();

        var shown = context.withImages(List.of(jpeg), "");
        var current = shown.input().getLast();
        assertThat(current.content()).isEqualTo("[The user sent an image without text.]");
        assertThat(current.images()).containsExactly(jpeg);
        assertThat(shown.input().getFirst().content()).endsWith(ConversationContextBuilder.IMAGE_RULES);
        assertThat(shown.input().subList(0, shown.input().size() - 1))
                .allMatch(t -> t.images().isEmpty());
        assertThat(context.withImages(List.of(), "x")).isSameAs(context);
    }

    @Test
    void responsesInputKeepsTextTurnsPlainAndSendsImagesAsDataUrls() {
        var turns = List.of(
                new ConversationContextBuilder.Turn("system", "Rules"),
                new ConversationContextBuilder.Turn("user", "Look", List.of(jpeg)));
        var tree = json.readTree(json.writeValueAsString(ResponsesApiTransport.input(turns)));
        assertThat(tree.get(0).propertyNames()).containsExactlyInAnyOrder("role", "content");
        assertThat(tree.get(0).path("content").asText()).isEqualTo("Rules");
        var parts = tree.get(1).path("content");
        assertThat(tree.get(1).path("role").asText()).isEqualTo("user");
        assertThat(parts.get(0).path("type").asText()).isEqualTo("input_text");
        assertThat(parts.get(0).path("text").asText()).isEqualTo("Look");
        assertThat(parts.get(1).path("type").asText()).isEqualTo("input_image");
        assertThat(parts.get(1).path("image_url").asText()).isEqualTo("data:image/jpeg;base64,AQID");
        assertThat(parts.get(1).path("detail").asText()).isEqualTo("auto");
    }

    @Test
    void plainTurnSerializationNeverIncludesImageBytes() {
        var text = json.writeValueAsString(new ConversationContextBuilder.Turn("user", "Look", List.of(jpeg)));
        assertThat(text).isEqualTo("{\"role\":\"user\",\"content\":\"Look\"}");
    }
}
