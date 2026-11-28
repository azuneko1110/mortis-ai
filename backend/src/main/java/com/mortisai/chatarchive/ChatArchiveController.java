package com.mortisai.chatarchive;

import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class ChatArchiveController {
    private final ChatSearch search;
    private final MessageWindow windows;
    private final ConversationExport exports;

    public ChatArchiveController(ChatSearch search, MessageWindow windows, ConversationExport exports) {
        this.search = search;
        this.windows = windows;
        this.exports = exports;
    }

    @GetMapping("/messages/search")
    public ResponseEntity<ChatSearch.Page> search(
            @RequestParam String q,
            @RequestParam(defaultValue = "ALL_CONVERSATIONS") String scope,
            @RequestParam(required = false) UUID conversationId,
            @RequestParam(defaultValue = "20") int limit,
            @RequestParam(required = false) String cursor) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(search.search(q, scope, conversationId, limit, cursor));
    }

    @GetMapping("/conversations/{id}/messages/window")
    public ResponseEntity<MessageWindow.Window> window(
            @PathVariable UUID id,
            @RequestParam(required = false) UUID target,
            @RequestParam(required = false) UUID before,
            @RequestParam(required = false) UUID after) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(windows.get(id, target, before, after));
    }

    @GetMapping("/conversations/{id}/export")
    public void export(
            @PathVariable UUID id, @RequestParam(defaultValue = "markdown") String format, HttpServletResponse response)
            throws IOException {
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("X-Content-Type-Options", "nosniff");
        try (var file = exports.prepare(id, format)) {
            response.setContentType(file.type());
            response.setContentLengthLong(file.length());
            response.setHeader(
                    "Content-Disposition",
                    ContentDisposition.attachment()
                            .filename(file.filename())
                            .build()
                            .toString());
            file.transfer(response.getOutputStream());
        }
    }
}
