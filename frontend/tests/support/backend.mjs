// Isolated, in-memory REST fixture for BFF UI tests. Never connects to PostgreSQL.
import { createServer } from "node:http";
import { randomUUID, createHash } from "node:crypto";
let memories = [];
const portraitRows = new Map(),
  portraitObjects = new Map(),
  portraitSettings = new Map();
let loreEntries = [];
const memorySettings = new Map();
const summaryRows = new Map(),
  summaryJobRows = new Map(),
  summaryEligible = new Map();
const characterStates = new Map(),
  stateJobs = new Map();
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
    const rawChunks = [];
    for await (const chunk of req) rawChunks.push(chunk);
    const rawBytes = Buffer.concat(rawChunks),
      raw = rawBytes.toString("utf8");
    const multipart = req.headers["content-type"]?.startsWith(
      "multipart/form-data",
    );
    const uploaded = multipart
      ? (
          await new Response(rawBytes, {
            headers: { "Content-Type": req.headers["content-type"] },
          }).formData()
        ).get("file")
      : null;
    const body = multipart ? {} : raw ? JSON.parse(raw) : {};
    if (path === "/__reset" && req.method === "POST") {
      for (const s of pendingStreams.values()) s.res.end();
      pendingStreams.clear();
      generations.clear();
      characters = [];
      memories = [];
      portraitRows.clear();
      portraitObjects.clear();
      portraitSettings.clear();
      loreEntries = [];
      memorySettings.clear();
      summaryRows.clear();
      summaryJobRows.clear();
      summaryEligible.clear();
      characterStates.clear();
      stateJobs.clear();
      conversations = [];
      messages = [];
      faults = [];
      tick = 0;
      receipts.clear();
      importedIds.clear();
      return reply(200, {});
    }
    if (path === "/__summary-eligible" && req.method === "POST") {
      summaryEligible.set(body.conversationId, body.count);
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
    const summaryRoute = path.match(
      /^\/api\/v1\/conversations\/([^/]+)\/(summary|summary-settings|summary-generations)$/,
    );
    if (summaryRoute) {
      const [, id, resource] = summaryRoute;
      if (!conversations.some((c) => c.id === id)) return fail();
      const current = {
        conversationId: id,
        text: "",
        coveredThrough: 0,
        coveredMessageCount: 0,
        version: 0,
        mode: "MANUAL",
        source: "NONE",
        updatedAt: now(),
        eligibleOlderTurns: summaryEligible.get(id) ?? 0,
        recentTurns: 9,
        minTurns: 4,
        maxCharacters: 2500,
        ...summaryRows.get(id),
      };
      if (resource === "summary-generations") {
        if (req.method === "GET")
          return reply(200, summaryJobRows.get(id) ?? []);
        if (current.mode === "OFF" || current.eligibleOlderTurns < 4)
          return fail(400);
        const saved = {
          ...current,
          text: "- USER: A completed conversation highlight.",
          source: "AI",
          coveredThrough: 4,
          coveredMessageCount: 8,
          version: current.version + 1,
          updatedAt: now(),
          eligibleOlderTurns: 0,
        };
        summaryRows.set(id, saved);
        const job = { id: body.requestId, status: "completed" };
        summaryJobRows.set(id, [job]);
        return reply(202, job);
      }
      if (req.method === "GET")
        return reply(
          200,
          resource === "summary-settings"
            ? { version: current.version, mode: current.mode }
            : current,
        );
      if (body.version !== current.version)
        return fail(409, "summary_conflict");
      let saved = {
        ...current,
        version: current.version + 1,
        updatedAt: now(),
      };
      if (resource === "summary-settings") saved.mode = body.mode;
      else if (req.method === "DELETE")
        saved = {
          ...saved,
          text: "",
          source: "NONE",
          coveredThrough: 0,
          coveredMessageCount: 0,
        };
      else {
        if (!trim(body.text) || body.text.length > 2500) return fail(400);
        saved.text = trim(body.text);
        saved.source = "MANUAL";
      }
      summaryRows.set(id, saved);
      return reply(200, saved);
    }
    const portraitRoute = path.match(
      /^\/api\/v1\/characters\/([^/]+)\/(portraits|portrait-settings)(?:\/([^/]+))?$/,
    );
    if (portraitRoute) {
      const [, characterId, resource, expression] = portraitRoute;
      if (!characters.some((c) => c.id === characterId)) return fail();
      const key = characterId + ":" + expression;
      if (resource === "portrait-settings" && req.method === "PUT")
        portraitSettings.set(characterId, body.expressionVariantsEnabled);
      if (resource === "portraits" && expression) {
        if (
          ![
            "DEFAULT",
            "NEUTRAL",
            "HAPPY",
            "SAD",
            "WORRIED",
            "FRUSTRATED",
            "CALM",
          ].includes(expression)
        )
          return fail(400);
        if (req.method === "POST") {
          if (!uploaded || uploaded.size < 1 || uploaded.size > 5 * 1024 * 1024)
            return fail(400);
          const bytes = Buffer.from(await uploaded.arrayBuffer());
          if (
            !bytes
              .subarray(0, 8)
              .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          )
            return fail(400);
          const at = now();
          const row = {
            id: randomUUID(),
            characterId,
            expression,
            originalFilename: uploaded.name.split(/[\\/]/).at(-1),
            contentType: "image/png",
            fileSize: bytes.length,
            width: bytes.readUInt32BE(16),
            height: bytes.readUInt32BE(20),
            createdAt: at,
            updatedAt: at,
          };
          portraitRows.set(key, row);
          portraitObjects.set(key, bytes);
          return reply(200, row);
        }
        if (!portraitRows.has(key)) return fail();
        if (req.method === "DELETE") {
          portraitRows.delete(key);
          portraitObjects.delete(key);
          return reply(204);
        }
        if (req.method === "GET") {
          const etag = '"' + portraitRows.get(key).id + '"';
          res.writeHead(req.headers["if-none-match"] === etag ? 304 : 200, {
            "Content-Type": "image/png",
            "Cache-Control": "no-cache, must-revalidate",
            "X-Content-Type-Options": "nosniff",
            ETag: etag,
          });
          res.end(
            req.headers["if-none-match"] === etag
              ? undefined
              : portraitObjects.get(key),
          );
          return;
        }
      }
      const portraits = [...portraitRows.values()].filter(
        (p) => p.characterId === characterId,
      );
      const enabled = portraitSettings.get(characterId) ?? false;
      const mood = enabled
        ? (characterStates.get(characterId)?.emotion.mood ?? "NEUTRAL")
        : "DEFAULT";
      const selectedExpression = portraits.some((p) => p.expression === mood)
        ? mood
        : portraits.some((p) => p.expression === "DEFAULT")
          ? "DEFAULT"
          : null;
      return reply(200, {
        portraits,
        expressionVariantsEnabled: enabled,
        selectedExpression,
      });
    }
    const stateRoute = path.match(
      /^\/api\/v1\/characters\/([^/]+)\/state(?:\/(reset|evaluations))?$/,
    );
    if (stateRoute) {
      const [, id, resource] = stateRoute;
      if (!characters.some((c) => c.id === id)) return fail();
      const initial = () => ({
        characterId: id,
        relationship: {
          familiarity: 0,
          trust: 0,
          stage: "STRANGER",
          updatedAt: now(),
          version: 0,
        },
        emotion: {
          mood: "NEUTRAL",
          intensity: 0,
          updatedAt: now(),
          version: 0,
        },
        settings: { mode: "MANUAL", version: 0 },
      });
      const current = characterStates.get(id) ?? initial();
      if (resource === "evaluations") {
        if (req.method === "GET") return reply(200, stateJobs.get(id) ?? []);
        if (current.settings.mode !== "LLM_ASSISTED") return fail(400);
        const job = { id: body.requestId, status: "completed" };
        stateJobs.set(id, [job]);
        return reply(202, job);
      }
      if (req.method === "GET") return reply(200, current);
      if (
        body.relationshipVersion !== current.relationship.version ||
        body.emotionVersion !== current.emotion.version ||
        body.settingsVersion !== current.settings.version
      )
        return fail(409, "state_conflict");
      const reset = resource === "reset";
      if (
        !reset &&
        ((body.mood === "NEUTRAL") !== (body.intensity === 0) ||
          [body.familiarity, body.trust, body.intensity].some(
            (n) => !Number.isInteger(n) || n < 0 || n > 100,
          ))
      )
        return fail(400);
      const saved = {
        characterId: id,
        relationship: {
          familiarity: reset ? 0 : body.familiarity,
          trust: reset ? 0 : body.trust,
          stage: reset ? "STRANGER" : body.stage,
          updatedAt: now(),
          version: current.relationship.version + 1,
        },
        emotion: {
          mood: reset ? "NEUTRAL" : body.mood,
          intensity: reset ? 0 : body.intensity,
          updatedAt: now(),
          version: current.emotion.version + 1,
        },
        settings: {
          mode: reset ? "MANUAL" : body.mode,
          version: current.settings.version + 1,
        },
      };
      characterStates.set(id, saved);
      return reply(200, saved);
    }
    const loreRoute = path.match(
      /^\/api\/v1\/characters\/([^/]+)\/lore(?:\/([^/]+))?$/,
    );
    if (loreRoute) {
      const [, characterId, entryId] = loreRoute;
      if (!characters.some((c) => c.id === characterId)) return fail();
      const entries = loreEntries
        .filter((e) => e.characterId === characterId)
        .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
      if (entryId === "preview" && req.method === "POST") {
        // UI-only fixture; real activation is verified against Spring Boot in full-stack tests.
        const query = body.message
          .normalize("NFKC")
          .toLowerCase()
          .replace(/\s+/gu, " ");
        let used = 0;
        const included = [],
          excluded = [],
          selected = [];
        for (const entry of entries) {
          if (
            !entry.enabled ||
            !(
              entry.activationMode === "ALWAYS" ||
              entry.keywords.some((k) =>
                query.includes(k.normalize("NFKC").toLowerCase()),
              )
            )
          )
            continue;
          const item = {
            name: entry.name,
            content: entry.content,
            category: entry.category,
            canonType: entry.canonType,
          };
          const size = JSON.stringify([...selected, item]).length + 500;
          const exclusion =
            included.length >= 5
              ? "ENTRY_LIMIT"
              : size > 3000
                ? "BUDGET"
                : null;
          const row = {
            id: entry.id,
            name: entry.name,
            reason: entry.activationMode,
            priority: entry.priority,
            characters: JSON.stringify(item).length,
            exclusion,
          };
          if (exclusion) excluded.push(row);
          else {
            included.push(row);
            selected.push(item);
            used = size;
          }
        }
        return reply(200, {
          json: selected.length ? JSON.stringify(selected) : null,
          used,
          budget: 3000,
          included,
          excluded,
        });
      }
      const entry = entries.find((e) => e.id === entryId);
      if (req.method === "GET")
        return entryId
          ? entry
            ? reply(200, entry)
            : fail()
          : reply(200, entries);
      if (entryId && !entry) return fail();
      if (req.method === "DELETE") {
        if (
          Number(
            new URL(req.url, "http://localhost").searchParams.get("version"),
          ) !== entry.version
        )
          return fail(409, "lore_conflict");
        loreEntries = loreEntries.filter((e) => e.id !== entryId);
        return reply(204);
      }
      if (!["POST", "PUT"].includes(req.method)) return fail(405);
      if (entry && body.version !== entry.version)
        return fail(409, "lore_conflict");
      const keywords = [
        ...new Map(
          (body.keywords ?? []).map((k) => [
            k.trim().replace(/\s+/gu, " ").normalize("NFKC").toLowerCase(),
            k.trim().replace(/\s+/gu, " "),
          ]),
        ).values(),
      ];
      const fields = {
        name: trim(body.name),
        content: trim(body.content),
        keywords,
        category: body.category ?? "OTHER",
        canonType: body.canonType ?? "CANON",
        activationMode: body.activationMode ?? "KEYWORD",
        priority: body.priority ?? 50,
        enabled: body.enabled ?? true,
      };
      if (
        !fields.name ||
        !fields.content ||
        (fields.activationMode === "KEYWORD" && !keywords.length)
      )
        return fail(400);
      if (entry) {
        Object.assign(entry, fields, {
          version: entry.version + 1,
          updatedAt: now(),
        });
        return reply(200, entry);
      }
      const created = {
        ...fields,
        id: randomUUID(),
        characterId,
        version: 0,
        createdAt: now(),
        updatedAt: now(),
      };
      loreEntries.push(created);
      return reply(201, created);
    }
    const memoryRoute = path.match(
      /^\/api\/v1\/characters\/([^/]+)\/(memories|memory-settings|memory-capabilities|memory-extractions)(?:\/([^/]+))?$/,
    );
    if (memoryRoute) {
      const [, characterId, resource, id] = memoryRoute;
      if (!characters.some((c) => c.id === characterId)) return fail();
      if (resource === "memory-capabilities")
        return reply(200, {
          semanticEnabled: false,
          embeddingModel: "openai/text-embedding-3-small",
          dimensions: 1536,
          indexed: 0,
          total: memories.filter((m) => m.characterId === characterId).length,
          jobs: [],
        });
      if (resource === "memory-extractions")
        return reply(202, {
          id: body.requestId,
          status: "completed",
          savedCount: 0,
        });
      if (resource === "memory-settings") {
        if (req.method === "PUT")
          memorySettings.set(characterId, {
            autoExtraction: body.extractionMode
              ? body.extractionMode !== "OFF"
              : body.autoExtraction === true,
            extractionMode:
              body.extractionMode ??
              (body.autoExtraction ? "RULE_BASED" : "OFF"),
          });
        return reply(
          200,
          memorySettings.get(characterId) ?? { autoExtraction: false },
        );
      }
      if (req.method === "GET")
        return reply(
          200,
          memories
            .filter((m) => m.characterId === characterId)
            .sort(
              (a, b) =>
                b.updatedAt.localeCompare(a.updatedAt) ||
                b.id.localeCompare(a.id),
            ),
        );
      if (req.method === "POST") {
        const saved = {
          id: randomUUID(),
          characterId,
          conversationId: null,
          category: body.category,
          content: trim(body.content),
          source: "MANUAL",
          createdAt: now(),
          updatedAt: now(),
        };
        if (!saved.content || saved.content.length > 1000) return fail(400);
        memories.push(saved);
        return reply(201, saved);
      }
      const found = memories.find(
        (m) => m.id === id && m.characterId === characterId,
      );
      if (!found) return fail();
      if (req.method === "PUT") {
        Object.assign(found, {
          content: trim(body.content),
          category: body.category,
          updatedAt: now(),
        });
        return reply(200, found);
      }
      if (req.method === "DELETE") {
        memories = memories.filter((m) => m !== found);
        return reply(204);
      }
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
      if (resource === "characters") {
        for (const [key, row] of portraitRows)
          if (row.characterId === id) {
            portraitRows.delete(key);
            portraitObjects.delete(key);
          }
        portraitSettings.delete(id);
      }
      if (resource === "characters")
        loreEntries = loreEntries.filter((e) => e.characterId !== id);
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
          ? [
              "name",
              "description",
              "avatar",
              "personality",
              "systemPrompt",
              "initiative",
              "expressionStyle",
              "responseLength",
              "internalMonologueEnabled",
            ]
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
              initiative: body.initiative ?? item?.initiative ?? "MEDIUM",
              expressionStyle:
                body.expressionStyle ?? item?.expressionStyle ?? "DIALOGUE",
              responseLength:
                body.responseLength ?? item?.responseLength ?? "MEDIUM",
              internalMonologueEnabled:
                body.internalMonologueEnabled ??
                item?.internalMonologueEnabled ??
                false,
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
