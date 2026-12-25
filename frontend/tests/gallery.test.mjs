import { test } from "node:test";
import assert from "node:assert/strict";
import {
  columnCount,
  dealColumns,
  galleryPage,
  maxGalleryUpload,
  refreshFirstPage,
} from "../app/features/gallery/model.ts";
import {
  galleryCollection,
  galleryResource,
} from "../app/lib/api/gallery.server.ts";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// Higher numbers are newer.
const image = (n) => ({
  id: id(n),
  contentType: "image/png",
  width: 20,
  height: 30,
  createdAt: new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString(),
  canDelete: true,
});
const range = (from, to) =>
  Array.from({ length: from - to + 1 }, (_, i) => image(from - i));
const user = {
  id: id(1),
  email: "fixture@example.test",
  displayName: "Fixture",
  role: "MEMBER",
  status: "ACTIVE",
};
const headers = {
  Cookie: "MORTIS_SESSION=alice",
  "X-CSRF-TOKEN": "caller-token",
};

async function mock(fetch, run) {
  const original = globalThis.fetch;
  globalThis.fetch = fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}

test("columns are dealt left to right and follow the available width", () => {
  assert.deepEqual(
    dealColumns(["a", "b", "c", "d"], 3).map((c) => c.map((x) => x.item)),
    [["a", "d"], ["b"], ["c"]],
  );
  assert.deepEqual([360, 600, 950, 1300].map(columnCount), [2, 3, 4, 5]);
});

test("a refreshed first page keeps loaded older images", () => {
  const loaded = { items: range(100, 11), nextCursor: "deep", total: 110 };
  // Two new images arrived and image 90 was deleted.
  const first = {
    items: range(102, 52).filter((x) => x.id !== id(90)),
    nextCursor: "first",
    total: 111,
    focused: null,
  };
  const next = refreshFirstPage(loaded, first);
  assert.equal(next.items.length, 91);
  assert.equal(next.items[0].id, id(102));
  assert.ok(!next.items.some((x) => x.id === id(90)));
  assert.equal(new Set(next.items.map((x) => x.id)).size, 91);
  assert.equal(next.nextCursor, "deep");
  assert.equal(next.total, 111);
});

test("a refreshed first page replaces a list it no longer connects to", () => {
  const loaded = { items: range(50, 1), nextCursor: null, total: 50 };
  const first = {
    items: range(200, 151),
    nextCursor: "first",
    total: 200,
    focused: null,
  };
  assert.deepEqual(refreshFirstPage(loaded, first).items, first.items);
  const short = { items: range(3, 1), nextCursor: null, total: 3 };
  assert.equal(refreshFirstPage(loaded, short).items.length, 3);
});

test("gallery pages reject malformed images", () => {
  const page = { items: [image(1)], nextCursor: null, total: 1, focused: null };
  assert.deepEqual(galleryPage(page), page);
  for (const change of [
    { id: "../x" },
    { width: 0 },
    { contentType: "image/svg+xml" },
    { canDelete: undefined },
  ])
    assert.throws(() =>
      galleryPage({ ...page, items: [{ ...image(1), ...change }] }),
    );
});

const upload = (file) => {
  const form = new FormData();
  form.set("file", file);
  return new Request("https://mortis.example/resources/gallery", {
    method: "POST",
    headers,
    body: form,
  });
};

test("uploads are forwarded with the caller's session and CSRF token", async () => {
  let sent;
  await mock(
    async (url, options) => {
      if (url.pathname === "/api/auth/me") return Response.json(user);
      sent = { path: url.pathname, ...options };
      return Response.json(image(2), { status: 201 });
    },
    async () => {
      const response = await galleryCollection(
        upload(new File(["png"], "a.png", { type: "image/png" })),
      );
      assert.deepEqual(await response.json(), { image: image(2) });
      assert.equal(sent.path, "/api/v1/gallery");
      assert.equal(sent.headers["X-CSRF-TOKEN"], "caller-token");
      assert.equal(await sent.body.get("file").text(), "png");
    },
  );
});

test("oversized uploads stop before the backend and a full gallery is distinct", async () => {
  const calls = [];
  await mock(
    async (url) => {
      calls.push(url.pathname);
      return url.pathname === "/api/auth/me"
        ? Response.json(user)
        : Response.json({ code: "gallery_full" }, { status: 409 });
    },
    async () => {
      const big = await galleryCollection(
        upload(new File([new Uint8Array(maxGalleryUpload + 1)], "a.png")),
      );
      assert.equal(big.init.status, 400);
      assert.ok(!calls.includes("/api/v1/gallery"));
      const full = await galleryCollection(upload(new File(["x"], "a.png")));
      assert.equal(full.init.status, 409);
      assert.equal(full.data.error.kind, "galleryFull");
    },
  );
});

test("visitors read images but cannot change the gallery", async () => {
  const calls = [];
  await mock(
    async (url, options) => {
      calls.push(`${options.method} ${url.pathname}`);
      return url.pathname === "/api/auth/me"
        ? Response.json({ code: "unauthenticated" }, { status: 401 })
        : new Response("bytes", { headers: { "Content-Type": "image/png" } });
    },
    async () => {
      const url = `https://mortis.example/resources/gallery/${id(1)}`;
      const read = await galleryResource(new Request(url), id(1));
      assert.equal(read.status, 200);
      const remove = await galleryResource(
        new Request(url, { method: "DELETE", headers }),
        id(1),
      );
      assert.equal(remove.init.status, 401);
      assert.deepEqual(calls, [
        `GET /api/v1/gallery/${id(1)}`,
        "GET /api/auth/me",
      ]);
    },
  );
});

test("image responses keep validators and refuse unexpected types", async () => {
  let type = "image/webp";
  await mock(
    async (url) =>
      url.pathname === "/api/auth/me"
        ? Response.json(user)
        : new Response("bytes", {
            headers: { "Content-Type": type, ETag: '"x"' },
          }),
    async () => {
      const get = () =>
        galleryResource(
          new Request(`https://mortis.example/resources/gallery/${id(1)}`, {
            headers,
          }),
          id(1),
        );
      const ok = await get();
      assert.equal(ok.headers.get("ETag"), '"x"');
      assert.match(ok.headers.get("Content-Security-Policy"), /sandbox/);
      type = "text/html";
      assert.equal((await get()).init.status, 502);
    },
  );
});
