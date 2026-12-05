package com.mortisai.chatarchive;

import com.mortisai.common.exception.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.sql.Timestamp;
import java.time.Clock;
import java.util.*;
import java.util.concurrent.Semaphore;
import org.slf4j.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;
import tools.jackson.databind.ObjectMapper;

@Service
public class ConversationExport {
    public static final int MAX_BYTES = 64 * 1024 * 1024;
    private static final Logger log = LoggerFactory.getLogger(ConversationExport.class);
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final Clock clock;
    private final Semaphore slots = new Semaphore(4);
    private final org.springframework.transaction.support.TransactionTemplate snapshot;

    public ConversationExport(
            JdbcTemplate jdbc,
            ObjectMapper json,
            Clock clock,
            org.springframework.transaction.PlatformTransactionManager transactions) {
        this.jdbc = jdbc;
        this.json = json;
        this.clock = clock;
        snapshot = new org.springframework.transaction.support.TransactionTemplate(transactions);
        snapshot.setReadOnly(true);
        snapshot.setIsolationLevel(org.springframework.transaction.TransactionDefinition.ISOLATION_REPEATABLE_READ);
        snapshot.setTimeout(35);
    }

    public final class Prepared implements AutoCloseable {
        private final Path path;
        private final long length;
        private final String filename, type;
        private boolean closed;

        Prepared(Path path, long length, String filename, String type) {
            this.path = path;
            this.length = length;
            this.filename = filename;
            this.type = type;
        }

        public long length() {
            return length;
        }

        public String filename() {
            return filename;
        }

        public String type() {
            return type;
        }

        public void transfer(OutputStream destination) throws IOException {
            try (var input = Files.newInputStream(path)) {
                input.transferTo(destination);
            }
        }

        @Override
        public synchronized void close() {
            if (!closed) {
                closed = true;
                remove(path);
                slots.release();
            }
        }
    }

    private static void remove(Path path) {
        try {
            Files.deleteIfExists(path);
        } catch (IOException error) {
            log.warn("Temporary conversation export cleanup failed");
        }
    }

    static String filename(UUID id, String format) {
        return "mortis-conversation-" + id + (format.equals("json") ? ".json" : ".md");
    }
    // Fenced literals prevent content, titles and names from becoming metadata/headings.
    static String fence(String text) {
        int longest = 0, run = 0;
        for (int cp : text.codePoints().toArray()) {
            run = cp == '`' ? run + 1 : 0;
            longest = Math.max(longest, run);
        }
        String delimiter = "`".repeat(Math.max(3, longest + 1));
        return delimiter + "text\n" + text + "\n" + delimiter + "\n";
    }

    public Prepared prepare(UUID conversation, String format) {
        if (!Set.of("markdown", "json").contains(format))
            throw new InvalidReferenceException("Choose markdown or json export.");
        if (!slots.tryAcquire()) throw new ExportFailure(false);
        Prepared[] prepared = {null};
        try {
            return snapshot.execute(status -> {
                prepared[0] = build(conversation, format);
                return prepared[0];
            });
        } catch (RuntimeException error) {
            if (prepared[0] != null) prepared[0].close();
            else slots.release();
            throw error;
        }
    }

    private Prepared build(UUID conversation, String format) {
        com.mortisai.security.OwnerAccess.conversation(jdbc, conversation, false);
        Path path = null;
        try {
            jdbc.execute("SET LOCAL statement_timeout = '3000'");
            var metadata = jdbc
                    .queryForList(
                            "SELECT c.id,c.title,c.character_id,ch.name FROM conversations c LEFT JOIN characters ch ON ch.id=c.character_id WHERE c.id=?",
                            conversation)
                    .stream()
                    .findFirst()
                    .orElseThrow(() -> new ResourceNotFoundException("Conversation"));
            String exportedAt = clock.instant().toString();
            boolean isJson = format.equals("json");
            long deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(30);
            path = Files.createTempFile("mortis-export-", ".tmp");
            try (var output = new LimitedOutput(Files.newOutputStream(path), MAX_BYTES);
                    var writer = new BufferedWriter(new OutputStreamWriter(output, StandardCharsets.UTF_8))) {
                var character = new LinkedHashMap<String, Object>();
                character.put("id", metadata.get("character_id"));
                character.put("name", metadata.get("name"));
                var info = new LinkedHashMap<String, Object>();
                info.put("id", conversation);
                info.put("title", metadata.get("title"));
                info.put("character", character);
                if (isJson)
                    writer.write("{\"format\":\"mortis-conversation\",\"version\":1,\"exportedAt\":"
                            + json.writeValueAsString(exportedAt) + ",\"conversation\":" + json.writeValueAsString(info)
                            + ",\"messages\":[");
                else
                    writer.write("# Mortis AI Conversation\n\n## Title\n\n" + fence((String) metadata.get("title"))
                            + "\n## Character\n\n" + fence(Objects.toString(metadata.get("name"), "No character"))
                            + "\nExported at: " + exportedAt + "\nConversation ID: " + conversation + "\n\n---\n\n");
                Timestamp at = null;
                UUID id = null;
                boolean first = true;
                for (; ; ) {
                    if (System.nanoTime() > deadline) throw new ExportFailure(false);
                    // Image bytes are not exported; each message lists its images' metadata in sent order.
                    String sql =
                            "SELECT m.id,m.role,m.content,m.created_at,(SELECT string_agg(i.id::text||' '||i.content_type||' '||i.width||' '||i.height,',' ORDER BY i.position) FROM message_images i WHERE i.message_id=m.id) AS images FROM messages m WHERE m.conversation_id=?";
                    var args = new ArrayList<Object>();
                    args.add(conversation);
                    if (at != null) {
                        sql += " AND (m.created_at,m.id)>(?,?)";
                        args.add(at);
                        args.add(id);
                    }
                    var rows = jdbc.queryForList(sql + " ORDER BY m.created_at,m.id LIMIT 100", args.toArray());
                    for (var row : rows) {
                        at = (Timestamp) row.get("created_at");
                        id = (UUID) row.get("id");
                        String role = (String) row.get("role"), content = (String) row.get("content");
                        var images = images((String) row.get("images"));
                        if (isJson) {
                            if (!first) writer.write(",");
                            var message = new LinkedHashMap<String, Object>();
                            message.put("id", id);
                            message.put("role", role);
                            message.put("content", content);
                            message.put("createdAt", at.toInstant().toString());
                            if (!images.isEmpty()) message.put("images", images);
                            writer.write(json.writeValueAsString(message));
                        } else
                            writer.write("## " + role + " — " + at.toInstant() + "\n\nMessage ID: " + id + "\n\n"
                                    + (images.isEmpty()
                                            ? ""
                                            : "Images: " + images.size() + " (not included in this export)\n\n")
                                    + fence(content) + "\n");
                        first = false;
                    }
                    if (rows.size() < 100) break;
                }
                if (isJson) writer.write("]}\n");
            }
            return new Prepared(
                    path,
                    Files.size(path),
                    filename(conversation, format),
                    isJson ? "application/json;charset=UTF-8" : "text/markdown;charset=UTF-8");
        } catch (IOException error) {
            if (path != null) remove(path);
            throw new ExportFailure(false);
        } catch (RuntimeException error) {
            if (path != null) remove(path);
            throw error;
        }
    }

    private static List<Map<String, Object>> images(String aggregated) {
        if (aggregated == null || aggregated.isEmpty()) return List.of();
        var result = new ArrayList<Map<String, Object>>();
        for (String item : aggregated.split(",")) {
            String[] part = item.split(" ");
            var image = new LinkedHashMap<String, Object>();
            image.put("id", part[0]);
            image.put("contentType", part[1]);
            image.put("width", Integer.parseInt(part[2]));
            image.put("height", Integer.parseInt(part[3]));
            result.add(image);
        }
        return result;
    }

    static class LimitedOutput extends FilterOutputStream {
        private final long limit;
        private long written;

        LimitedOutput(OutputStream output, long limit) {
            super(output);
            this.limit = limit;
        }

        private void reserve(int count) {
            if (written + count > limit) throw new ExportFailure(true);
            written += count;
        }

        @Override
        public void write(int value) throws IOException {
            reserve(1);
            out.write(value);
        }

        @Override
        public void write(byte[] bytes, int offset, int length) throws IOException {
            reserve(length);
            out.write(bytes, offset, length);
        }
    }
}
