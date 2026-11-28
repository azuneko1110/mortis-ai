package com.mortisai.lore;

import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.mortisai.common.exception.ApiExceptionHandler;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(LoreController.class)
@Import({
    ApiExceptionHandler.class,
    LoreBodyLimit.class,
    com.mortisai.security.SecurityConfiguration.class,
    com.mortisai.security.MvcIdentityConfiguration.class
})
class LoreMvcTest {
    @Autowired
    MockMvc mvc;

    @MockitoBean
    LoreService service;

    @MockitoBean
    LoreContextBuilder context;

    final String base = "/api/v1/characters/" + UUID.randomUUID() + "/lore";

    @ParameterizedTest
    @ValueSource(
            strings = {
                "{}",
                "{\"name\":\"n\",\"content\":\"c\",\"activationMode\":\"SEMANTIC\"}",
                "{\"name\":\"n\",\"content\":\"c\",\"category\":\"INVALID\"}",
                "{\"name\":\"n\",\"content\":\"c\",\"canonType\":0}",
                "{\"name\":\"n\",\"content\":\"c\",\"priority\":101}",
                "{\"name\":\"n\",\"content\":\"c\",\"keywords\":[\"\"]}"
            })
    void invalidInputIsRejectedBeforeService(String body) throws Exception {
        mvc.perform(post(base).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(service);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "\"priority\":1.5",
                "\"priority\":\"50\"",
                "\"version\":0.5",
                "\"enabled\":\"true\"",
                "\"keywords\":[4]",
                "\"name\":123"
            })
    void scalarCoercionsDoNotBypassFieldTypes(String field) throws Exception {
        mvc.perform(post(base).contentType(MediaType.APPLICATION_JSON).content("{" + field + "}"))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(service);
    }

    @Test
    void oversizedBodiesAreBoundedBeforeJsonParsing() throws Exception {
        mvc.perform(post(base).contentType(MediaType.APPLICATION_JSON).content(" ".repeat(LoreBodyLimit.MAX_BYTES + 1)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid_reference"));
        verifyNoInteractions(service);
    }

    @Test
    void conflictAndUnknownIdsUseExistingProblemDetails() throws Exception {
        UUID c = UUID.randomUUID(), id = UUID.randomUUID();
        doThrow(new LoreConflict()).when(service).delete(c, id, 0);
        mvc.perform(delete("/api/v1/characters/" + c + "/lore/" + id + "?version=0"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("lore_conflict"));
        mvc.perform(get("/api/v1/characters/not-a-uuid/lore")).andExpect(status().isBadRequest());
        mvc.perform(post(base + "/preview")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"message\":\" \"}"))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(context);
    }
}
