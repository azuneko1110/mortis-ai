package com.mortisai.generation;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.mortisai.common.exception.ApiExceptionHandler;
import com.mortisai.common.exception.ResourceNotFoundException;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@WebMvcTest(GenerationController.class)
@Import({
    ApiExceptionHandler.class,
    com.mortisai.security.SecurityConfiguration.class,
    com.mortisai.security.MvcIdentityConfiguration.class
})
class GenerationMvcTest {
    @Autowired
    MockMvc mvc;

    @MockitoBean
    ChatGenerationService service;

    private final String path = "/api/v1/conversations/" + UUID.randomUUID() + "/generate";
    private final String body = "{\"requestId\":\"" + UUID.randomUUID() + "\",\"content\":\"Hello\"}";

    @Test
    void rejectsBlankMessagesAndBrowserAssignedRoles() throws Exception {
        for (String invalid : new String[] {
            "{}", body.replace("Hello", " "), body.replace("\"content\"", "\"role\":\"ASSISTANT\",\"content\"")
        })
            mvc.perform(post(path).contentType(MediaType.APPLICATION_JSON).content(invalid))
                    .andExpect(status().isBadRequest());
        verify(service, never()).start(any(), any(), any(), anyBoolean());
    }

    @Test
    void missingConfigurationAndConversationAreSafeHttpFailures() throws Exception {
        when(service.start(any(), any(), any(), anyBoolean())).thenThrow(new GenerationFailure("configuration"));
        mvc.perform(post(path).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("generation_configuration"));
        doThrow(new ResourceNotFoundException("Conversation")).when(service).start(any(), any(), any(), anyBoolean());
        mvc.perform(post(path).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isNotFound());
    }

    @Test
    void endpointReturnsOrderedSseFrames() throws Exception {
        var emitter = new SseEmitter();
        emitter.send(SseEmitter.event().name("started").data("one"));
        emitter.send(SseEmitter.event().name("delta").data("two"));
        emitter.complete();
        when(service.start(any(), any(), any(), anyBoolean())).thenReturn(emitter);
        var result = mvc.perform(
                        post(path).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(request().asyncStarted())
                .andReturn();
        mvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.TEXT_EVENT_STREAM))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("event:started")));
        verify(service).start(any(), any(), eq("Hello"), eq(false));
    }

    @Test
    void onlyAnExplicitTrueMarksAConfession() throws Exception {
        when(service.start(any(), any(), any(), anyBoolean())).thenReturn(new SseEmitter());
        mvc.perform(
                post(path).contentType(MediaType.APPLICATION_JSON).content(body.replace("}", ",\"confession\":true}")));
        verify(service).start(any(), any(), eq("Hello"), eq(true));
        mvc.perform(
                post(path).contentType(MediaType.APPLICATION_JSON).content(body.replace("}", ",\"confession\":null}")));
        verify(service).start(any(), any(), eq("Hello"), eq(false));
    }

    @Test
    void imageOnlyMessagesPassTheirIdsAndOversizedListsAreRejected() throws Exception {
        when(service.start(any(), any(), any(), anyBoolean(), anyList())).thenReturn(new SseEmitter());
        var image = java.util.UUID.randomUUID();
        mvc.perform(post(path)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body.replace("Hello", " ").replace("}", ",\"imageIds\":[\"" + image + "\"]}")));
        verify(service).start(any(), any(), eq(""), eq(false), eq(java.util.List.of(image)));

        String five = String.join(
                ",",
                java.util.stream.Stream.generate(() -> "\"" + java.util.UUID.randomUUID() + "\"")
                        .limit(5)
                        .toList());
        mvc.perform(post(path)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body.replace("}", ",\"imageIds\":[" + five + "]}")))
                .andExpect(status().isBadRequest());
        mvc.perform(post(path)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body.replace("Hello", " ").replace("}", ",\"imageIds\":[]}")))
                .andExpect(status().isBadRequest());
        verify(service, never()).start(any(), any(), eq("Hello"), anyBoolean(), anyList());
    }
}
