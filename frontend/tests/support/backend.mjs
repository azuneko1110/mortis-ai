// Isolated, in-memory REST fixture for BFF UI tests. Never connects to PostgreSQL.
import { createServer } from "node:http";
import { randomUUID, createHash } from "node:crypto";
let imagesEnabled = true;
let guestAccess = false;
let guestLimit = 10;
// Newest first: { owner, bytes, image }.
const galleryImages = [];
let galleryClock = Date.parse("2026-11-01T00:00:00Z");
let memories = [];
const portraitRows = new Map(),
  portraitObjects = new Map(),
  portraitSettings = new Map();
// Chat image uploads: id -> { conversationId, bytes, image, messageId }.
const chatImages = new Map();
let loreEntries = [];
const memorySettings = new Map();
const summaryRows = new Map(),
  summaryJobRows = new Map(),
  summaryEligible = new Map();
const characterStates = new Map(),
  stateJobs = new Map();
const initialState = (id) => ({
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
  settings: {
    mode: "MANUAL",
    version: 0,
    basicProgressionEnabled: false,
    basicProgressionEffective: false,
  },
  romance: {
    enabled: false,
    disposition: "SLOW",
    style: "AUTO",
    affection: 0,
    status: "NONE",
    confessionAvailableAt: null,
  },
});
let characters = [],
  conversations = [],
  messages = [],
  faults = [],
  tick = 0;
let receipts = new Map(),
  importedIds = new Set();
const owners = new Map();
let generationStarts = 0,
  generationStops = 0;
const generations = new Map();
const pendingStreams = new Map();
const authSessions = new Map();
const fixtureAccount = {
  id: "12345678-1234-1234-1234-123456789012",
  email: "member@example.test",
  displayName: "Fixture Member",
  role: "MEMBER",
  status: "ACTIVE",
};
const friendAccount = {
  ...fixtureAccount,
  id: "12345678-1234-1234-1234-123456789013",
  email: "friend@example.test",
  displayName: "Fixture Friend",
};
const adminAccount = {
  ...fixtureAccount,
  id: "12345678-1234-1234-1234-123456789014",
  email: "admin@example.test",
  displayName: "Fixture Admin",
  role: "ADMIN",
};
const accounts = [fixtureAccount, friendAccount, adminAccount];
const accountView = (account) =>
  account.role === "GUEST"
    ? {
        ...account,
        guestReplies: {
          limit: guestLimit,
          remaining: guestLimit - (guestReplies.get(account.id) ?? 0),
        },
      }
    : account;
const guestReplies = new Map();
const fixtureReply =
  "This is a local demo response. Your messages are saved by the test backend.";
function finishStreams(partial = false, text) {
  for (const [id, session] of pendingStreams) {
    const { res, conversation, user, requestId } = session;
    const send = (event, data) =>
      res.write(
        `event: ${event}\ndata: ${JSON.stringify({ conversationId: conversation.id, requestId, ...data })}\n\n`,
      );
    if (
      !authSessions.get(session.sessionId)?.authenticated ||
      authSessions.get(session.sessionId)?.disabled
    ) {
      send("error", {
        code: "cancelled",
        userPersisted: true,
        userMessageId: user.id,
      });
      pendingStreams.delete(id);
      res.end();
      continue;
    }
    if (partial) {
      if (typeof text === "string")
        session.fixtureText = (session.fixtureText ?? "") + text;
      send("delta", { text: text ?? "Hello / 你好 🌙" });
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
      const replyText = session.fixtureText ?? fixtureReply;
      if (session.fixtureText === undefined) send("delta", { text: replyText });
      const assistant = {
        id: randomUUID(),
        conversationId: conversation.id,
        role: "ASSISTANT",
        content: replyText,
        createdAt: now(),
        // The backend always sends this MessageResponse field; null for plain replies.
        presentation: null,
        images: [],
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
  const url = new URL(req.url, "http://localhost");
  // Explicit test-data setup namespace; never exposed by the application backend.
  const seed = url.pathname.startsWith("/__seed/api/v1/");
  const path = seed ? url.pathname.slice("/__seed".length) : url.pathname;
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
      imagesEnabled = true;
      guestAccess = false;
      guestReplies.clear();
      galleryImages.length = 0;
      authSessions.clear();
      generationStarts = 0;
      generationStops = 0;
      owners.clear();
      for (const s of pendingStreams.values()) s.res.end();
      pendingStreams.clear();
      generations.clear();
      characters = [];
      memories = [];
      portraitRows.clear();
      portraitObjects.clear();
      chatImages.clear();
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
    if (path === "/__images-enabled" && req.method === "POST") {
      imagesEnabled = body.enabled;
      return reply(200, {});
    }
    if (path === "/__guest-access" && req.method === "POST") {
      guestAccess = body.enabled;
      guestLimit = body.limit ?? 10;
      return reply(200, {});
    }
    if (path === "/__fault" && req.method === "POST") {
      faults.push(body);
      return reply(200, {});
    }
    if (path === "/__generation-stats")
      return reply(200, {
        starts: generationStarts,
        stops: generationStops,
        active: pendingStreams.size,
      });
    if (path === "/__disconnect") {
      for (const stream of pendingStreams.values()) stream.res.destroy();
      pendingStreams.clear();
      return reply(200, {});
    }
    if (path === "/__auth/revoke" && req.method === "POST") {
      for (const session of authSessions.values()) {
        session.authenticated = false;
        session.disabled = body.reason === "disabled";
      }
      finishStreams();
      return reply(200, {});
    }
    if (path === "/__advance") {
      finishStreams();
      return reply(200, {});
    }
    if (path === "/__delta") {
      finishStreams(
        true,
        typeof body.text === "string" ? body.text : undefined,
      );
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
    if (path.startsWith("/api/auth/")) {
      const id = (req.headers.cookie ?? "").match(
        /(?:^|;\s*)MORTIS_SESSION=([^;]+)/,
      )?.[1];
      let session = authSessions.get(id);
      const setSession = (key) =>
        res.setHeader(
          "Set-Cookie",
          `MORTIS_SESSION=${key}; Path=/; HttpOnly; SameSite=Lax`,
        );
      if (path === "/api/auth/csrf" && req.method === "GET") {
        if (!session) {
          const key = randomUUID();
          session = {
            token: randomUUID(),
            authenticated: false,
            disabled: false,
          };
          authSessions.set(key, session);
          setSession(key);
        }
        return reply(200, {
          token: session.token,
          headerName: "X-CSRF-TOKEN",
          parameterName: "_csrf",
        });
      }
      if (
        req.method === "POST" &&
        (!session || session.token !== req.headers["x-csrf-token"])
      )
        return fail(403, "csrf_invalid");
      if (path === "/api/auth/login" && req.method === "POST") {
        const account = accounts.find(
          (candidate) => candidate.email === body.email,
        );
        if (
          !account ||
          body.password !== "fixture-password" ||
          session.disabled
        )
          return fail(401, "invalid_credentials");
        authSessions.delete(id);
        const key = randomUUID();
        session = {
          token: randomUUID(),
          authenticated: true,
          disabled: false,
          account,
        };
        authSessions.set(key, session);
        setSession(key);
        return reply(200, account);
      }
      if (path === "/api/auth/guest" && req.method === "GET")
        return reply(200, { enabled: guestAccess });
      if (path === "/api/auth/guest" && !session.authenticated) {
        if (!guestAccess) return fail(403, "guest_access_disabled");
        authSessions.delete(id);
        const key = randomUUID();
        session = {
          token: randomUUID(),
          authenticated: true,
          disabled: false,
          account: {
            id: randomUUID(),
            email: null,
            displayName: "Guest",
            role: "GUEST",
            status: "ACTIVE",
          },
        };
        authSessions.set(key, session);
        setSession(key);
      }
      if (path === "/api/auth/guest")
        return reply(200, accountView(session.account));
      if (!session?.authenticated || session.disabled) {
        res.setHeader(
          "Set-Cookie",
          "MORTIS_SESSION=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
        );
        return fail(401, "unauthenticated");
      }
      if (path === "/api/auth/me" && req.method === "GET")
        return reply(200, accountView(session.account));
      if (path === "/api/auth/password" && req.method === "POST") {
        if (body.currentPassword !== "fixture-password")
          return reply(400, {
            code: "validation_failed",
            errors: { currentPassword: "is not accepted" },
          });
        const owner = session.account.id;
        for (const [key, other] of authSessions)
          if (other.account?.id === owner) authSessions.delete(key);
        return reply(204);
      }
      if (path === "/api/auth/logout" && req.method === "POST") {
        authSessions.delete(id);
        res.setHeader(
          "Set-Cookie",
          "MORTIS_SESSION=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
        );
        return reply(204);
      }
      return fail(405);
    }
    const visitor =
      req.method === "GET" &&
      (/^\/api\/v1\/gallery(\/[^/]+)?$/.test(path) ||
        (guestAccess && path.startsWith("/api/v1/public-characters")));
    if (path.startsWith("/api/v1/") && !seed && !visitor) {
      const id = (req.headers.cookie ?? "").match(
        /(?:^|;\s*)MORTIS_SESSION=([^;]+)/,
      )?.[1];
      const session = authSessions.get(id);
      if (!session?.authenticated || session.disabled)
        return fail(401, "unauthenticated");
      if (
        !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
        session.token !== req.headers["x-csrf-token"]
      )
        return fail(403, "csrf_invalid");
    }
    const sessionId = (req.headers.cookie ?? "").match(
      /(?:^|;\s*)MORTIS_SESSION=([^;]+)/,
    )?.[1];
    const actor =
      authSessions.get(sessionId)?.account?.id ??
      (visitor ? null : fixtureAccount.id);
    const parentId = path.match(
      /^\/api\/v1\/(?:characters|conversations)\/([^/]+)/,
    )?.[1];
    if (
      !seed &&
      parentId &&
      owners.has(parentId) &&
      owners.get(parentId) !== actor
    )
      return fail(404);
    if (path.startsWith("/api/v1/navigation/") && req.method === "GET") {
      const own = (row) => (owners.get(row.id) ?? fixtureAccount.id) === actor;
      const chats = conversations
        .filter(own)
        .sort(
          (a, b) =>
            b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id),
        );
      const chat = chats.find(
        (c) => c.id === url.searchParams.get("conversationId"),
      );
      const library = path.endsWith("/characters");
      const rows = library
        ? characters
            .filter(own)
            .sort(
              (a, b) =>
                b.createdAt.localeCompare(a.createdAt) ||
                b.id.localeCompare(a.id),
            )
            .map(({ id, name, avatar, description, createdAt }) => ({
              id,
              name,
              avatar,
              description,
              createdAt,
              latestConversationId:
                chats.find((c) => c.characterId === id)?.id ?? null,
            }))
        : chats;
      const offset = Number(url.searchParams.get("cursor") ?? 0);
      const items = rows.slice(offset, offset + 50);
      const active = library
        ? rows.find(
            (c) =>
              c.id ===
              (url.searchParams.get("characterId") ?? chat?.characterId),
          )
        : chat;
      return reply(200, {
        items,
        nextCursor: rows.length > offset + 50 ? String(offset + 50) : null,
        focused: active && !items.includes(active) ? active : null,
        ...(!library && { imagesEnabled }),
      });
    }
    const orderedMessages = (conversationId) =>
      messages
        .filter((m) => m.conversationId === conversationId)
        .sort(
          (a, b) =>
            a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
        );
    const windowRoute = path.match(
      /^\/api\/v1\/conversations\/([^/]+)\/messages\/window$/,
    );
    if (windowRoute && req.method === "GET") {
      const conversationId = windowRoute[1];
      if (!conversations.some((c) => c.id === conversationId)) return fail();
      const rows = orderedMessages(conversationId),
        target = url.searchParams.get("target"),
        before = url.searchParams.get("before"),
        after = url.searchParams.get("after");
      if ([target, before, after].filter(Boolean).length > 1) return fail(400);
      const anchor = target ?? before ?? after,
        index = anchor ? rows.findIndex((m) => m.id === anchor) : -1;
      if (anchor && index < 0) return fail();
      const start = target
        ? Math.max(0, index - 50)
        : before
          ? Math.max(0, index - 100)
          : after
            ? index + 1
            : Math.max(0, rows.length - 100);
      const end = target
        ? index + 50
        : before
          ? index
          : Math.min(rows.length, start + 100);
      return reply(200, {
        messages: rows.slice(start, end),
        hasOlder: start > 0,
        hasNewer: end < rows.length,
      });
    }
    if (path === "/api/v1/messages/search" && req.method === "GET") {
      const q = (url.searchParams.get("q") ?? "").trim(),
        scope = url.searchParams.get("scope") ?? "ALL_CONVERSATIONS",
        conversationId = url.searchParams.get("conversationId"),
        limit = Number(url.searchParams.get("limit") ?? 20);
      if (
        !q ||
        [...q].length > 200 ||
        !["CURRENT_CONVERSATION", "ALL_CONVERSATIONS"].includes(scope) ||
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 50 ||
        (scope === "CURRENT_CONVERSATION" && !conversationId) ||
        (scope === "ALL_CONVERSATIONS" && conversationId)
      )
        return fail(400);
      if (conversationId && !conversations.some((c) => c.id === conversationId))
        return fail();
      const identity = JSON.stringify([q, scope, conversationId]);
      let position = null;
      try {
        if (url.searchParams.has("cursor")) {
          const cursor = JSON.parse(
            Buffer.from(url.searchParams.get("cursor"), "base64url").toString(),
          );
          if (cursor.identity !== identity) throw Error();
          position = cursor.position;
        }
      } catch {
        return fail(400);
      }
      const matching = messages
        .filter(
          (m) =>
            (!conversationId || m.conversationId === conversationId) &&
            conversations.some((c) => c.id === m.conversationId) &&
            m.content.toLowerCase().includes(q.toLowerCase()),
        )
        .sort(
          (a, b) =>
            b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
        )
        .filter(
          (m) =>
            !position ||
            m.createdAt < position.at ||
            (m.createdAt === position.at && m.id < position.id),
        );
      const selected = matching.slice(0, limit),
        last = selected.at(-1);
      return reply(200, {
        results: selected.map((m) => {
          const c = conversations.find((c) => c.id === m.conversationId),
            ch = characters.find((ch) => ch.id === c.characterId),
            start = Math.max(
              0,
              [
                ...m.content.slice(
                  0,
                  m.content.toLowerCase().indexOf(q.toLowerCase()),
                ),
              ].length - 10,
            );
          return {
            messageId: m.id,
            conversationId: c.id,
            conversationTitle: c.title,
            characterId: c.characterId,
            characterName: ch?.name ?? null,
            messageRole: m.role,
            createdAt: m.createdAt,
            previewText: [...m.content].slice(start, start + 220).join(""),
          };
        }),
        nextCursor:
          matching.length > limit
            ? Buffer.from(
                JSON.stringify({
                  identity,
                  position: { at: last.createdAt, id: last.id },
                }),
              ).toString("base64url")
            : null,
      });
    }
    const exportRoute = path.match(
      /^\/api\/v1\/conversations\/([^/]+)\/export$/,
    );
    if (exportRoute && req.method === "GET") {
      const c = conversations.find((c) => c.id === exportRoute[1]);
      if (!c) return fail();
      const format = url.searchParams.get("format") ?? "markdown";
      if (!["json", "markdown"].includes(format)) return fail(400);
      const ch = characters.find((ch) => ch.id === c.characterId),
        rows = orderedMessages(c.id);
      const fence = (text) => {
        const delimiter = "`".repeat(
          Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)),
        );
        return delimiter + "text\n" + text + "\n" + delimiter + "\n";
      };
      const text =
        format === "json"
          ? JSON.stringify({
              format: "mortis-conversation",
              version: 1,
              exportedAt: now(),
              conversation: {
                id: c.id,
                title: c.title,
                character: { id: c.characterId, name: ch?.name ?? null },
              },
              messages: rows.map(({ id, role, content, createdAt }) => ({
                id,
                role,
                content,
                createdAt,
              })),
            })
          : "# Mortis AI Conversation\n\n## Title\n\n" +
            fence(c.title) +
            "\n## Character\n\n" +
            fence(ch?.name ?? "No character") +
            "\nExported at: " +
            now() +
            "\n\n" +
            rows
              .map(
                (m) =>
                  "## " +
                  m.role +
                  " — " +
                  m.createdAt +
                  "\n\n" +
                  fence(m.content),
              )
              .join("\n");
      res.writeHead(200, {
        "Content-Type":
          format === "json"
            ? "application/json;charset=UTF-8"
            : "text/markdown;charset=UTF-8",
        "Content-Length": Buffer.byteLength(text),
        "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="mortis-conversation-${c.id}.${format === "json" ? "json" : "md"}"`,
      });
      res.end(text);
      return;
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
    const galleryRoute = path.match(/^\/api\/v1\/gallery(?:\/([^/]+))?$/);
    if (galleryRoute) {
      const imageId = galleryRoute[1];
      const account = authSessions.get(sessionId)?.account;
      const canDelete = (row) =>
        account?.role === "ADMIN" || row.owner === account?.id;
      const view = (row) => ({ ...row.image, canDelete: canDelete(row) });
      if (!imageId && req.method === "GET") {
        const offset = Number(url.searchParams.get("cursor") ?? 0);
        const page = galleryImages.slice(offset, offset + 50);
        const focused = galleryImages.find(
          (row) => row.image.id === url.searchParams.get("imageId"),
        );
        return reply(200, {
          items: page.map(view),
          nextCursor:
            galleryImages.length > offset + 50 ? String(offset + 50) : null,
          total: galleryImages.length,
          focused: focused && !page.includes(focused) ? view(focused) : null,
        });
      }
      if (!imageId && req.method === "POST") {
        const bytes = Buffer.from((await uploaded?.arrayBuffer()) ?? []);
        if (
          bytes.length > 10 * 1024 * 1024 ||
          bytes.readUInt32BE(0) !== 0x89504e47
        )
          return fail(400);
        const image = {
          id: randomUUID(),
          contentType: "image/png",
          width: bytes.readUInt32BE(16),
          height: bytes.readUInt32BE(20),
          createdAt: new Date(galleryClock++).toISOString(),
        };
        const row = { owner: actor, bytes, image };
        galleryImages.unshift(row);
        return reply(201, view(row));
      }
      const row = galleryImages.find(
        (candidate) => candidate.image.id === imageId,
      );
      if (!row) return fail();
      if (req.method === "DELETE") {
        if (!canDelete(row)) return fail();
        galleryImages.splice(galleryImages.indexOf(row), 1);
        return reply(204);
      }
      if (req.method === "GET") {
        res.writeHead(200, {
          "Content-Type": "image/png",
          "Cache-Control": "private, no-cache, must-revalidate",
          ETag: '"' + imageId + '"',
        });
        res.end(row.bytes);
        return;
      }
      return fail(405);
    }
    const chatImageRoute = path.match(
      /^\/api\/v1\/conversations\/([^/]+)\/images(?:\/([^/]+))?$/,
    );
    if (chatImageRoute) {
      const [, conversationId, imageId] = chatImageRoute;
      if (!conversations.some((c) => c.id === conversationId)) return fail();
      if (!imageId && req.method === "POST") {
        if (!uploaded || uploaded.size < 1 || uploaded.size > 5 * 1024 * 1024)
          return fail(400);
        const bytes = Buffer.from(await uploaded.arrayBuffer());
        if (
          !bytes
            .subarray(0, 8)
            .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        )
          return fail(400);
        const image = {
          id: randomUUID(),
          contentType: "image/png",
          width: bytes.readUInt32BE(16),
          height: bytes.readUInt32BE(20),
        };
        chatImages.set(image.id, { conversationId, bytes, image });
        return reply(201, image);
      }
      const row = chatImages.get(imageId);
      if (!row || row.conversationId !== conversationId) return fail();
      if (req.method === "DELETE") {
        if (row.messageId) return fail();
        chatImages.delete(imageId);
        return reply(204);
      }
      if (req.method === "GET") {
        res.writeHead(200, {
          "Content-Type": "image/png",
          "Cache-Control": "private, no-cache, must-revalidate",
          "X-Content-Type-Options": "nosniff",
          ETag: '"' + imageId + '"',
        });
        res.end(row.bytes);
        return;
      }
      return fail(405);
    }
    const takeDownRoute = path.match(
      /^\/api\/admin\/public-characters\/([^/]+)$/,
    );
    if (takeDownRoute && req.method === "DELETE") {
      if (authSessions.get(sessionId)?.account?.role !== "ADMIN")
        return fail(403, "forbidden");
      const target = characters.find(
        (c) => c.id === takeDownRoute[1] && c.publishedAt,
      );
      if (!target) return fail();
      target.publishedAt = null;
      return reply(204);
    }
    const publicationRoute = path.match(
      /^\/api\/v1\/characters\/([^/]+)\/publication$/,
    );
    if (publicationRoute) {
      const target = characters.find((c) => c.id === publicationRoute[1]);
      if (!target) return fail();
      if (req.method === "PUT" && target.copiedFromAuthor) return fail(400);
      target.publishedAt =
        req.method === "PUT" ? (target.publishedAt ?? now()) : null;
      return reply(200, target);
    }
    const publicRoute = path.match(
      /^\/api\/v1\/public-characters(?:\/([^/]+)(?:\/(copies|chats|portraits)(?:\/([^/]+))?)?)?$/,
    );
    if (publicRoute) {
      const [, characterId, child, expression] = publicRoute;
      const ownerOf = (c) => owners.get(c.id) ?? fixtureAccount.id;
      const authorOf = (c) =>
        accounts.find((account) => account.id === ownerOf(c)).displayName;
      const shared = (c) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        avatar: c.avatar,
        author: authorOf(c),
        mine: ownerOf(c) === actor,
        publishedAt: c.publishedAt,
      });
      const published = characters.filter((c) => c.publishedAt);
      if (!characterId) {
        const offset = Number(url.searchParams.get("cursor") ?? 0);
        const rows = published.sort((a, b) =>
          b.publishedAt.localeCompare(a.publishedAt),
        );
        return reply(200, {
          items: rows.slice(offset, offset + 24).map((c) => ({
            ...shared(c),
            portraitId: portraitRows.get(c.id + ":DEFAULT")?.id ?? null,
          })),
          nextCursor: rows.length > offset + 24 ? String(offset + 24) : null,
        });
      }
      const target = published.find((c) => c.id === characterId);
      if (!target) return fail();
      if (child === "portraits") {
        const bytes = portraitObjects.get(characterId + ":" + expression);
        if (!bytes) return fail();
        res.writeHead(200, { "Content-Type": "image/png" });
        return res.end(bytes);
      }
      const targetLore = loreEntries.filter(
        (e) => e.characterId === characterId && e.enabled,
      );
      const portraits = [...portraitRows.values()].filter(
        (p) => p.characterId === characterId,
      );
      if (child === "chats" && req.method === "POST") {
        const mine = characters.find(
          (c) => c.copiedFromId === target.id && ownerOf(c) === actor,
        );
        const at = now();
        const copy = mine ?? {
          ...target,
          id: randomUUID(),
          createdAt: at,
          updatedAt: at,
          publishedAt: null,
          copiedFromAuthor: authorOf(target),
        };
        if (!mine) {
          owners.set(copy.id, actor);
          characters.push(copy);
          Object.defineProperty(copy, "copiedFromId", { value: target.id });
        }
        let chat = conversations.find((c) => c.characterId === copy.id);
        if (!chat) {
          chat = {
            id: randomUUID(),
            title: body.title,
            characterId: copy.id,
            createdAt: at,
            updatedAt: at,
          };
          owners.set(chat.id, actor);
          conversations.push(chat);
        }
        return reply(200, { characterId: copy.id, conversationId: chat.id });
      }
      if (child === "copies" && req.method === "POST") {
        const at = now();
        const copy = {
          ...target,
          id: randomUUID(),
          createdAt: at,
          updatedAt: at,
          publishedAt: null,
          copiedFromAuthor: authorOf(target),
        };
        owners.set(copy.id, actor);
        characters.push(copy);
        for (const entry of targetLore)
          loreEntries.push({
            ...entry,
            id: randomUUID(),
            characterId: copy.id,
          });
        for (const row of portraits) {
          const key = copy.id + ":" + row.expression;
          portraitRows.set(key, {
            ...row,
            id: randomUUID(),
            characterId: copy.id,
            originalFilename: "portrait.png",
          });
          portraitObjects.set(
            key,
            portraitObjects.get(characterId + ":" + row.expression),
          );
        }
        return reply(201, copy);
      }
      return reply(200, {
        ...shared(target),
        personality: target.personality,
        systemPrompt: target.systemPrompt,
        exampleDialogues: target.exampleDialogues,
        initiative: target.initiative,
        expressionStyle: target.expressionStyle,
        responseLength: target.responseLength,
        internalMonologueEnabled: target.internalMonologueEnabled,
        portraits: portraits.map(({ id, expression }) => ({ id, expression })),
        lore: targetLore.map((e) => ({
          id: e.id,
          name: e.name,
          content: e.content,
          keywords: e.keywords,
          category: e.category,
          canonType: e.canonType,
          activationMode: e.activationMode,
          priority: e.priority,
        })),
      });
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
      /^\/api\/v1\/characters\/([^/]+)\/state(?:\/(refresh|reset|evaluations|romance\/end))?$/,
    );
    const completeReset = path.match(/^\/api\/v1\/characters\/([^/]+)\/reset$/);
    if (stateRoute || completeReset) {
      const [, id, resource] = stateRoute ?? completeReset;
      if (completeReset && req.method !== "POST") return fail();
      if (!characters.some((c) => c.id === id)) return fail();
      const current = characterStates.get(id) ?? initialState(id);
      if (resource === "refresh")
        return reply(200, {
          state: current,
          pending: current.settings.basicProgressionEffective,
        });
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
      if (resource === "romance/end") {
        if (current.romance.status !== "DATING") return fail(400);
        const ended = {
          ...current,
          relationship: {
            ...current.relationship,
            version: current.relationship.version + 1,
          },
          romance: {
            ...current.romance,
            status: "NONE",
            affection: Math.min(current.romance.affection, 20),
          },
        };
        characterStates.set(id, ended);
        return reply(200, ended);
      }
      const reset = resource === "reset" || Boolean(completeReset);
      if (
        !reset &&
        ((body.mood === "NEUTRAL") !== (body.intensity === 0) ||
          [body.familiarity, body.trust, body.intensity].some(
            (n) => !Number.isInteger(n) || n < 0 || n > 100,
          ) ||
          (body.affection !== undefined &&
            (!Number.isInteger(body.affection) ||
              body.affection < 0 ||
              body.affection > 100)) ||
          (body.romanceDisposition !== undefined &&
            !["OPEN", "SLOW", "NEVER"].includes(body.romanceDisposition)) ||
          (body.romanceStyle !== undefined &&
            !["AUTO", "TSUNDERE", "DIRECT", "RESERVED", "CLINGY"].includes(
              body.romanceStyle,
            )))
      )
        return fail(400);
      // Mirrors CharacterState.romanceStatus: reset turns romance off and keeps the disposition.
      const romanceEnabled =
        !reset && (body.romanceEnabled ?? current.romance.enabled);
      const disposition =
        (!reset && body.romanceDisposition) || current.romance.disposition;
      const affection = reset
        ? 0
        : (body.affection ?? current.romance.affection);
      const stage = reset ? "STRANGER" : body.stage;
      const romanceStatus =
        !romanceEnabled || disposition === "NEVER"
          ? "NONE"
          : current.romance.status === "DATING"
            ? "DATING"
            : ["FAMILIAR", "CLOSE"].includes(stage) && affection >= 30
              ? "INTERESTED"
              : "NONE";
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
          basicProgressionEnabled: reset
            ? false
            : (body.basicProgressionEnabled ??
              current.settings.basicProgressionEnabled),
          basicProgressionEffective:
            !reset &&
            (body.basicProgressionEnabled ??
              current.settings.basicProgressionEnabled) &&
            body.mode !== "OFF",
        },
        romance: {
          enabled: romanceEnabled,
          disposition,
          // Reset keeps the authored style, like the disposition.
          style: (!reset && body.romanceStyle) || current.romance.style,
          affection,
          status: romanceStatus,
          confessionAvailableAt: reset
            ? null
            : current.romance.confessionAvailableAt,
        },
      };
      characterStates.set(id, saved);
      if (completeReset) {
        const removed = conversations
          .filter((chat) => chat.characterId === id)
          .map((chat) => chat.id);
        conversations = conversations.filter((chat) => chat.characterId !== id);
        messages = messages.filter(
          (message) => !removed.includes(message.conversationId),
        );
        for (const chat of removed) {
          summaryRows.delete(chat);
          summaryJobRows.delete(chat);
          summaryEligible.delete(chat);
          pendingStreams.get(chat)?.res.end();
          pendingStreams.delete(chat);
        }
        memories = memories.filter((memory) => memory.characterId !== id);
        memorySettings.delete(id);
        stateJobs.delete(id);
        return reply(200, removed);
      }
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
          memorySettings.get(characterId) ?? {
            autoExtraction: false,
            extractionMode: "OFF",
          },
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
          presentation: null,
          images: [],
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
      generationStops++;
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
      const imageIds = body.imageIds ?? [];
      if (
        previous &&
        (previous.conversationId !== id ||
          previous.content !== body.content ||
          previous.imageIds.join() !== imageIds.join())
      )
        return fail(400);
      if (
        !previous &&
        imageIds.some(
          (imageId) =>
            chatImages.get(imageId)?.conversationId !== id ||
            chatImages.get(imageId)?.messageId,
        )
      )
        return fail(400);
      let user = previous?.user;
      if (!user && body.confession === true) {
        // A stand-in for the backend's decision: an eligible confession is always accepted here.
        const state = characterStates.get(item.characterId);
        if (
          !state?.romance.enabled ||
          state.romance.status === "DATING" ||
          state.romance.confessionAvailableAt
        )
          return fail(400);
        characterStates.set(item.characterId, {
          ...state,
          relationship: {
            ...state.relationship,
            version: state.relationship.version + 1,
          },
          romance: { ...state.romance, status: "DATING" },
        });
      }
      if (!user) {
        user = {
          id: randomUUID(),
          conversationId: id,
          role: "USER",
          content: body.content.trim(),
          createdAt: now(),
          presentation: null,
          images: imageIds.map((imageId) => {
            const row = chatImages.get(imageId);
            row.messageId = "pending";
            return row.image;
          }),
        };
        for (const imageId of imageIds)
          chatImages.get(imageId).messageId = user.id;
        messages.push(user);
        item.updatedAt = user.createdAt;
        generations.set(body.requestId, {
          user,
          content: body.content,
          conversationId: id,
          imageIds,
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
      generationStarts++;
      guestReplies.set(actor, (guestReplies.get(actor) ?? 0) + 1);
      pendingStreams.set(id, {
        res,
        conversation: item,
        user,
        requestId: body.requestId,
        sessionId,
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
          presentation: null,
          images: [],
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
          : collection
              .filter(
                (row) =>
                  seed || (owners.get(row.id) ?? fixtureAccount.id) === actor,
              )
              .sort(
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
              "exampleDialogues",
              "initiative",
              "expressionStyle",
              "responseLength",
              "internalMonologueEnabled",
              req.method === "PUT"
                ? "expectedUpdatedAt"
                : "initialRelationship",
            ]
          : req.method === "PUT"
            ? ["title"]
            : ["title", "characterId"];
      if (Object.keys(body).some((key) => !allowed.includes(key)))
        return fail(400);
      if (
        resource === "characters" &&
        req.method === "PUT" &&
        body.expectedUpdatedAt != null &&
        body.expectedUpdatedAt !== item.updatedAt
      )
        return fail(409, "character_conflict");
      const timestamp = now();
      const fields =
        resource === "characters"
          ? {
              name: trim(body.name),
              description: trim(body.description),
              avatar: body.avatar ?? null,
              personality: trim(body.personality),
              systemPrompt: trim(body.systemPrompt),
              exampleDialogues:
                body.exampleDialogues ?? item?.exampleDialogues ?? [],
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
        ...(resource === "characters" && {
          publishedAt: null,
          copiedFromAuthor: null,
        }),
      };
      owners.set(created.id, actor);
      collection.push(created);
      if (body.initialRelationship) {
        const { affection, ...relationship } = body.initialRelationship;
        const initial = initialState(created.id);
        characterStates.set(created.id, {
          ...initial,
          relationship: { ...initial.relationship, ...relationship },
          romance: { ...initial.romance, affection },
        });
      }
      return reply(201, created);
    }
    fail(405);
  } catch {
    fail(400);
  }
}).listen(4199, "127.0.0.1");
