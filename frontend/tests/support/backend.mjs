// Isolated, in-memory REST fixture for BFF UI tests. Never connects to PostgreSQL.
import { createServer } from "node:http";
import { randomUUID, createHash } from "node:crypto";
let characters = [],
  conversations = [],
  messages = [],
  faults = [],
  tick = 0;
let receipts = new Map(),
  importedIds = new Set();
const generations = new Map();
const pendingStreams = new Map();
const fixtureReply =
  "This is a local demo response. Your messages are saved by the test backend.";
function finishStreams(partial = false) {
  for (const [id, session] of pendingStreams) {
    const { res, conversation, user, requestId } = session;
    const send = (event, data) =>
      res.write(
        `event: ${event}\ndata: ${JSON.stringify({ conversationId: conversation.id, requestId, ...data })}\n\n`,
      );
    if (partial) {
      send("delta", { text: "Hello / 你好 🌙" });
      continue;
    }
    const faultIndex = faults.findIndex((f) => f.role === "ASSISTANT");
    if (faultIndex >= 0) {
      const [fault] = faults.splice(faultIndex, 1);
      send("error", {
        code: fault.code ?? "unexpected",
        userPersisted: true,
        userMessageId: user.id,
      });
    } else {
      send("delta", { text: fixtureReply });
      const assistant = {
        id: randomUUID(),
        conversationId: conversation.id,
        role: "ASSISTANT",
        content: fixtureReply,
        createdAt: now(),
      };
      messages.push(assistant);
      conversation.updatedAt = assistant.createdAt;
      generations.get(requestId).assistant = assistant;
      send("completed", {
        assistantMessageId: assistant.id,
        assistantMessage: assistant,
      });
    }
    pendingStreams.delete(id);
    res.end();
  }
}
const now = () => new Date(Date.now() + tick++).toISOString();
const trim = (s) => (typeof s === "string" ? s.trim() : "");
createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  const reply = (status, value) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(value === undefined ? undefined : JSON.stringify(value));
  };
  const fail = (status = 404, code = "TEST") =>
    reply(status, {
      title: "Fixture failure",
      status,
      code,
      errors: status === 400 ? { name: "invalid" } : undefined,
    });
  try {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    if (path === "/__reset" && req.method === "POST") {
      for (const s of pendingStreams.values()) s.res.end();
      pendingStreams.clear();
      generations.clear();
      characters = [];
      conversations = [];
      messages = [];
      faults = [];
      tick = 0;
      receipts.clear();
      importedIds.clear();
      return reply(200, {});
    }
    if (path === "/__fault" && req.method === "POST") {
      faults.push(body);
      return reply(200, {});
    }
    if (path === "/__advance") {
      finishStreams();
      return reply(200, {});
    }
    if (path === "/__delta") {
      finishStreams(true);
      return reply(200, {});
    }
    let lateFault = null;
    const faultIndex = faults.findIndex(
      (f) =>
        (!f.method || f.method === req.method) &&
        (!f.path ||
          path.endsWith(f.path) ||
          (path.endsWith("/generate") &&
            f.path === "/messages" &&
            f.role === "USER")) &&
        (!f.role ||
          body.role === f.role ||
          (path.endsWith("/generate") && f.role === "USER")),
    );
    if (faultIndex >= 0) {
      const [fault] = faults.splice(faultIndex, 1);
      if (fault.delay) await new Promise((r) => setTimeout(r, fault.delay));
      if (fault.afterCommit) lateFault = fault;
      else if (fault.status) return fail(fault.status, fault.code);
    }
    if (path === "/api/v1/imports/legacy" && req.method === "POST") {
      const canonical = {
        ...body,
        characters: [...body.characters].sort((a, b) =>
          a.id.localeCompare(b.id),
        ),
        conversations: [...body.conversations].sort((a, b) =>
          a.id.localeCompare(b.id),
        ),
        messages: [...body.messages].sort(
          (a, b) =>
            a.conversationId.localeCompare(b.conversationId) ||
            a.createdAt.localeCompare(b.createdAt),
        ),
      };
      const fingerprint = createHash("sha256")
        .update(JSON.stringify(canonical))
        .digest("hex");
      if (receipts.has(fingerprint))
        return reply(200, { ...receipts.get(fingerprint), replayed: true });
      if (
        ["characters", "conversations", "messages"].some((kind) =>
          body[kind].some((item) => importedIds.has(`${kind}:${item.id}`)),
        )
      )
        return reply(409, { code: "legacy_import_overlap" });
      const mapped = Object.fromEntries(
        ["characters", "conversations", "messages"].map((kind) => [
          kind,
          body[kind].map((item) => ({ sourceId: item.id, id: randomUUID() })),
        ]),
      );
      const id = (kind, source) =>
        mapped[kind].find((item) => item.sourceId === source).id;
      const importedCharacters = body.characters.map((item) => ({
        ...item,
        id: id("characters", item.id),
      }));
      const importedConversations = body.conversations.map((item) => ({
        ...item,
        id: id("conversations", item.id),
        characterId:
          item.characterId === null ? null : id("characters", item.characterId),
      }));
      const last = new Map();
      let adjustedTimestamps = 0;
      const importedMessages = canonical.messages.map((item) => {
        let time = BigInt(Date.parse(item.createdAt)) * 1000n;
        if (
          last.has(item.conversationId) &&
          time <= last.get(item.conversationId)
        ) {
          time = last.get(item.conversationId) + 1n;
          adjustedTimestamps++;
        }
        last.set(item.conversationId, time);
        const at = new Date(Number(time / 1000n))
          .toISOString()
          .replace("Z", String(time % 1000n).padStart(3, "0") + "Z");
        return {
          ...item,
          id: id("messages", item.id),
          conversationId: id("conversations", item.conversationId),
          createdAt: at,
        };
      });
      characters.push(...importedCharacters);
      conversations.push(...importedConversations);
      messages.push(...importedMessages);
      for (const kind of ["characters", "conversations", "messages"])
        for (const item of body[kind]) importedIds.add(`${kind}:${item.id}`);
      const receipt = {
        fingerprint,
        importedAt: now(),
        replayed: false,
        adjustedTimestamps,
        ...mapped,
      };
      receipts.set(fingerprint, receipt);
      if (lateFault) return fail(lateFault.status);
      return reply(201, receipt);
    }
    const parts = path.split("/").filter(Boolean).slice(2);
    const [resource, id, child] = parts;
    if (!["characters", "conversations"].includes(resource)) return fail();
    const collection = resource === "characters" ? characters : conversations;
    const item = collection.find((x) => x.id === id);
    if (id && !item) return fail();
    if (child === "generations" && req.method === "DELETE") {
      const session = pendingStreams.get(id);
      if (session && session.requestId === parts[3]) {
        pendingStreams.delete(id);
        session.res.end();
      }
      return reply(204);
    }
    if (child === "generate" && req.method === "POST") {
      if (pendingStreams.has(id))
        return reply(409, { code: "generation_busy" });
      const previous = generations.get(body.requestId);
      if (
        previous &&
        (previous.conversationId !== id || previous.content !== body.content)
      )
        return fail(400);
      let user = previous?.user;
      if (!user) {
        user = {
          id: randomUUID(),
          conversationId: id,
          role: "USER",
          content: body.content.trim(),
          createdAt: now(),
        };
        messages.push(user);
        item.updatedAt = user.createdAt;
        generations.set(body.requestId, {
          user,
          content: body.content,
          conversationId: id,
        });
      }
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
      });
      res.write(
        `event: started\ndata: ${JSON.stringify({ conversationId: id, requestId: body.requestId, userMessageId: user.id, userMessage: user })}\n\n`,
      );
      if (previous?.assistant) {
        res.end(
          `event: completed\ndata: ${JSON.stringify({ conversationId: id, requestId: body.requestId, assistantMessageId: previous.assistant.id, assistantMessage: previous.assistant })}\n\n`,
        );
        return;
      }
      pendingStreams.set(id, {
        res,
        conversation: item,
        user,
        requestId: body.requestId,
      });
      res.on("close", () => {
        if (pendingStreams.get(id)?.res === res) pendingStreams.delete(id);
      });
      return;
    }
    if (child === "messages") {
      if (req.method === "GET")
        return reply(
          200,
          messages.filter((m) => m.conversationId === id),
        );
      if (req.method === "POST") {
        if (!trim(body.content) || !["USER", "ASSISTANT"].includes(body.role))
          return fail(400);
        const message = {
          id: randomUUID(),
          conversationId: id,
          role: body.role,
          content: trim(body.content),
          createdAt: now(),
        };
        messages.push(message);
        item.updatedAt = message.createdAt;
        return reply(201, message);
      }
    }
    if (req.method === "GET")
      return reply(
        200,
        id
          ? item
          : [...collection].sort(
              (a, b) =>
                b.updatedAt.localeCompare(a.updatedAt) ||
                b.id.localeCompare(a.id),
            ),
      );
    if (req.method === "DELETE") {
      collection.splice(collection.indexOf(item), 1);
      if (resource === "characters")
        conversations.forEach((c) => {
          if (c.characterId === id) c.characterId = null;
        });
      else messages = messages.filter((m) => m.conversationId !== id);
      return reply(204);
    }
    if (req.method === "POST" || req.method === "PUT") {
      const allowed =
        resource === "characters"
          ? ["name", "description", "avatar", "personality", "systemPrompt"]
          : req.method === "PUT"
            ? ["title"]
            : ["title", "characterId"];
      if (Object.keys(body).some((key) => !allowed.includes(key)))
        return fail(400);
      const timestamp = now();
      const fields =
        resource === "characters"
          ? {
              name: trim(body.name),
              description: trim(body.description),
              avatar: body.avatar ?? null,
              personality: trim(body.personality),
              systemPrompt: trim(body.systemPrompt),
            }
          : {
              title: trim(body.title),
              ...(req.method === "POST"
                ? { characterId: body.characterId ?? null }
                : {}),
            };
      if (!(fields.name || fields.title)) return fail(400);
      if (req.method === "PUT") {
        Object.assign(item, fields, { updatedAt: timestamp });
        return reply(200, item);
      }
      const created = {
        id: randomUUID(),
        ...fields,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      collection.push(created);
      return reply(201, created);
    }
    fail(405);
  } catch {
    fail(400);
  }
}).listen(4199, "127.0.0.1");
