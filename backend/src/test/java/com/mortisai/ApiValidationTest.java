package com.mortisai;

import static org.assertj.core.api.Assertions.*;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.mortisai.character.CharacterController;
import com.mortisai.character.CharacterService;
import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.character.dto.CharacterResponse;
import com.mortisai.common.exception.ApiExceptionHandler;
import com.mortisai.common.exception.InvalidReferenceException;
import com.mortisai.common.exception.ResourceNotFoundException;
import com.mortisai.conversation.ConversationController;
import com.mortisai.conversation.ConversationService;
import com.mortisai.message.MessageController;
import com.mortisai.message.MessageService;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest({CharacterController.class, ConversationController.class, MessageController.class})
@Import({
    ApiExceptionHandler.class,
    com.mortisai.security.SecurityConfiguration.class,
    com.mortisai.security.MvcIdentityConfiguration.class
})
class ApiValidationTest {
    @Autowired
    MockMvc mvc;

    @MockitoBean
    CharacterService characters;

    @MockitoBean
    ConversationService conversations;

    @MockitoBean
    MessageService messages;

    private static final UUID ID = UUID.fromString("00000000-0000-0000-0000-000000000001");

    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"name\":\"   \"}", "{\"name\":null}"})
    void blankNamesReturnFieldSpecificProblemDetails(String json) throws Exception {
        mvc.perform(post("/api/v1/characters")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("validation_failed"))
                .andExpect(jsonPath("$.errors.name").isString())
                .andExpect(jsonPath("$.instance").value("/api/v1/characters"));
        verifyNoInteractions(characters);
    }

    @Test
    void characterFieldLengthsAndPresetAvatarAreValidated() throws Exception {
        mvc.perform(post("/api/v1/characters")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"" + "x".repeat(81) + "\",\"avatar\":\"https://example.com/picture\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors.name").exists())
                .andExpect(jsonPath("$.errors.avatar").exists());
    }

    @Test
    void normalizedRequestCreatesResourceWithLocationAndUtcTimestamps() throws Exception {
        var at = Instant.parse("2026-11-13T12:00:00Z");
        when(characters.create(any())).thenAnswer(invocation -> {
            CharacterRequest request = invocation.getArgument(0);
            assertThat(request.name()).isEqualTo("Luna");
            assertThat(request.description()).isEmpty();
            return new CharacterResponse(
                    ID, request.name(), "", null, "", "", com.mortisai.character.InitiativeLevel.MEDIUM, at, at);
        });
        mvc.perform(post("/api/v1/characters")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\" Luna \"}"))
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", "/api/v1/characters/" + ID))
                .andExpect(jsonPath("$.name").value("Luna"))
                .andExpect(jsonPath("$.createdAt").value(at.toString()));
    }

    @ParameterizedTest
    @ValueSource(strings = {"INVALID", "high", "", "0"})
    void unsupportedInitiativeIsRejected(String level) throws Exception {
        mvc.perform(post("/api/v1/characters")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Luna\",\"initiative\":\"" + level + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid_request"));
        verifyNoInteractions(characters);
    }

    @ParameterizedTest
    @ValueSource(strings = {"LOW", "MEDIUM", "HIGH"})
    void supportedInitiativeReachesCharacterService(String level) throws Exception {
        when(characters.create(any())).thenAnswer(invocation -> {
            CharacterRequest request = invocation.getArgument(0);
            assertThat(request.initiative().name()).isEqualTo(level);
            var at = Instant.now();
            return new CharacterResponse(ID, request.name(), "", null, "", "", request.initiative(), at, at);
        });
        mvc.perform(post("/api/v1/characters")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Luna\",\"initiative\":\"" + level + "\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.initiative").value(level));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "\"expressionStyle\":\"INVALID\"",
                "\"expressionStyle\":0",
                "\"expressionStyle\":\"roleplay\"",
                "\"responseLength\":\"LONG\"",
                "\"responseLength\":0",
                "\"internalMonologueEnabled\":\"invalid\""
            })
    void unsupportedExpressionValuesAreRejected(String field) throws Exception {
        mvc.perform(post("/api/v1/characters")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Quiet\"," + field + "}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid_request"));
        verifyNoInteractions(characters);
    }

    @Test
    void blankMessageContentAndMissingRoleAreValidationErrors() throws Exception {
        mvc.perform(post("/api/v1/conversations/" + ID + "/messages")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"role\":\"USER\",\"content\":\"   \"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("validation_failed"))
                .andExpect(jsonPath("$.errors.content").exists());
        mvc.perform(post("/api/v1/conversations/" + ID + "/messages")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"Hello\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors.role").exists());
        verifyNoInteractions(messages);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "{broken",
                "{\"role\":\"SYSTEM\",\"content\":\"Hello\"}",
                "{\"role\":\"USER\",\"content\":\"Hello\",\"id\":\"injected\"}"
            })
    void malformedJsonAndUnsupportedEnumOrFieldsHaveStableErrors(String json) throws Exception {
        mvc.perform(post("/api/v1/conversations/" + ID + "/messages")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid_request"))
                .andExpect(jsonPath("$.detail")
                        .value("Request body must be valid JSON with supported fields and values."));
    }

    @Test
    void titleUpdatesCannotReassignCharacters() throws Exception {
        mvc.perform(put("/api/v1/conversations/" + ID)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Renamed\",\"characterId\":\"" + ID + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid_request"));
        verifyNoInteractions(conversations);
    }

    @Test
    void invalidUuidAndMissingResourcesArePredictable() throws Exception {
        mvc.perform(get("/api/v1/characters/not-a-uuid"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid_parameter"));
        when(characters.get(ID)).thenThrow(new ResourceNotFoundException("Character"));
        mvc.perform(get("/api/v1/characters/" + ID))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("resource_not_found"));
        doThrow(new ResourceNotFoundException("Character")).when(characters).delete(ID);
        mvc.perform(delete("/api/v1/characters/" + ID)).andExpect(status().isNotFound());
    }

    @Test
    void invalidReferencesReturn400() throws Exception {
        when(conversations.create(any()))
                .thenThrow(new InvalidReferenceException("characterId must reference an existing character."));
        mvc.perform(post("/api/v1/conversations")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Chat\",\"characterId\":\"" + ID + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid_reference"));
    }

    @Test
    void deletesReturnNoContent() throws Exception {
        mvc.perform(delete("/api/v1/characters/" + ID))
                .andExpect(status().isNoContent())
                .andExpect(content().string(""));
        mvc.perform(delete("/api/v1/conversations/" + ID)).andExpect(status().isNoContent());
    }

    @Test
    void databaseAndUnexpectedFailuresDoNotExposeDetails() throws Exception {
        when(characters.list()).thenThrow(new DataIntegrityViolationException("SQL secret"));
        mvc.perform(get("/api/v1/characters"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("database_conflict"))
                .andExpect(content().string(not(containsString("SQL secret"))));
        when(conversations.list()).thenThrow(new IllegalStateException("private implementation detail"));
        mvc.perform(get("/api/v1/conversations"))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.code").value("internal_error"))
                .andExpect(content().string(not(containsString("private implementation detail"))))
                .andExpect(jsonPath("$.stackTrace").doesNotExist());
    }

    @Test
    void unsupportedMethodsRemain405InsteadOfBecoming500() throws Exception {
        mvc.perform(patch("/api/v1/characters/" + ID)).andExpect(status().isMethodNotAllowed());
    }
}
