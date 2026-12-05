import { test } from "node:test";
import assert from "node:assert/strict";
import { generationAction } from "../app/lib/api/generation.server.ts";
import {
  chatImageResource,
  chatImageUpload,
} from "../app/lib/api/chat-images.server.ts";
import { message } from "../app/lib/api/models.ts";
import {
  imageUrl,
  ImageUploadError,
  maxImageUpload,
  uploadImage,
} from "../app/features/chat/images.ts";

const conversation = "12345678-1234-1234-1234-123456789012",
  request = "12345678-1234-1234-1234-123456789013",
  image = "12345678-1234-1234-1234-123456789014",
  other = "12345678-1234-1234-1234-123456789015";
const user = {
  id: conversation,
  email: "fixture@example.test",
  displayName: "Fixture",
  role: "MEMBER",
  status: "ACTIVE",
};
const metadata = {
  id: image,
  contentType: "image/jpeg",
  width: 900,
  height: 600,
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

const generateRequest = (body) =>
  new Request("https://mortis.example/resources/generate", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({
      conversationId: conversation,
      requestId: request,
      ...body,
    }),
  });

test("generation forwards image ids and allows image-only messages", async () => {
  let sent;
  await mock(
    async (url, options) => {
      if (url.pathname === "/api/auth/me") return Response.json(user);
      sent = JSON.parse(options.body);
      return new Response("event: error\ndata: {}\n\n", {
        headers: { "Content-Type": "text/event-stream" },
      });
    },
    async () => {
      const response = await generationAction(
        generateRequest({ content: " ", imageIds: [image, other] }),
      );
      assert.equal(response.status, 200);
      await response.text();
      assert.deepEqual(sent, {
        requestId: request,
        content: " ",
        imageIds: [image, other],
      });
    },
  );
});

for (const [name, body] of [
  ["blank text without images", { content: " " }],
  [
    "too many images",
    { content: "hi", imageIds: [1, 2, 3, 4, 5].map(() => image) },
  ],
  ["duplicate images", { content: "hi", imageIds: [image, image] }],
  ["malformed image ids", { content: "hi", imageIds: ["../x"] }],
  ["non-array image ids", { content: "hi", imageIds: image }],
  [
    "images with a confession",
    { content: "hi", confession: true, imageIds: [image] },
  ],
]) {
  test(`generation rejects ${name} before calling the backend`, async () => {
    const calls = [];
    await mock(
      async (url) => {
        calls.push(url.pathname);
        return Response.json(user);
      },
      async () => {
        const response = await generationAction(generateRequest(body));
        assert.equal(response.init?.status ?? response.status, 400);
        assert.ok(!calls.some((path) => path.includes("/generate")));
      },
    );
  });
}

const uploadRequest = (form, extra = {}) =>
  new Request(
    `https://mortis.example/resources/conversations/${conversation}/images`,
    { method: "POST", headers: { ...headers, ...extra }, body: form },
  );

test("upload forwards one file as multipart and returns parsed metadata", async () => {
  let forwarded;
  await mock(
    async (url, options) => {
      if (url.pathname === "/api/auth/me") return Response.json(user);
      assert.equal(
        url.pathname,
        `/api/v1/conversations/${conversation}/images`,
      );
      assert.equal(options.method, "POST");
      forwarded = options.body;
      return Response.json(metadata, { status: 201 });
    },
    async () => {
      const form = new FormData();
      form.set(
        "file",
        new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" }),
      );
      const result = await chatImageUpload(uploadRequest(form), conversation);
      assert.deepEqual(result.data ?? result, { ok: true, image: metadata });
      assert.ok(forwarded instanceof FormData);
      assert.equal(forwarded.get("file").size, 3);
    },
  );
});

test("upload refuses oversized bodies and bad conversation ids without contacting the backend", async () => {
  const calls = [];
  await mock(
    async (url) => {
      calls.push(url.pathname);
      return Response.json(user);
    },
    async () => {
      // Raw bytes: a streamed FormData body keeps writing after the route cancels it.
      const tooLarge = await chatImageUpload(
        uploadRequest(new Uint8Array(maxImageUpload + 70000), {
          "Content-Type": "multipart/form-data; boundary=x",
        }),
        conversation,
      );
      assert.equal(tooLarge.init?.status, 413);
      const small = new FormData();
      small.set("file", new File([new Uint8Array(1)], "a.png"));
      const badId = await chatImageUpload(uploadRequest(small), "../etc");
      assert.equal(badId.init?.status, 404);
      assert.ok(!calls.some((path) => path.includes("/images")));
    },
  );
});

test("image reads stream only JPEG or PNG and keep private cache headers", async () => {
  await mock(
    async (url) => {
      if (url.pathname === "/api/auth/me") return Response.json(user);
      assert.equal(url.search, "?variant=thumbnail");
      return new Response(new Uint8Array([255, 216, 255]), {
        headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": "no-cache, private, must-revalidate",
          ETag: '"x-thumbnail"',
        },
      });
    },
    async () => {
      const response = await chatImageResource(
        new Request(
          `https://mortis.example${imageUrl(conversation, image, true)}`,
          {
            headers,
          },
        ),
        conversation,
        image,
      );
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Content-Type"), "image/jpeg");
      assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
      assert.match(response.headers.get("Cache-Control"), /private/);
      assert.match(response.headers.get("Content-Security-Policy"), /sandbox/);
    },
  );
  await mock(
    async (url) =>
      url.pathname === "/api/auth/me"
        ? Response.json(user)
        : new Response("<svg/>", {
            headers: { "Content-Type": "image/svg+xml" },
          }),
    async () => {
      const response = await chatImageResource(
        new Request(`https://mortis.example${imageUrl(conversation, image)}`, {
          headers,
        }),
        conversation,
        image,
      );
      assert.equal(response.init?.status ?? response.status, 502);
    },
  );
});

test("message parser accepts user images and rejects images on replies", () => {
  const base = {
    id: request,
    conversationId: conversation,
    role: "USER",
    content: "",
    createdAt: "2026-12-05T00:00:00Z",
  };
  assert.deepEqual(message({ ...base, images: [metadata] }).images, [metadata]);
  assert.equal(message({ ...base, images: [] }).images, undefined);
  assert.throws(() =>
    message({ ...base, role: "ASSISTANT", content: "x", images: [metadata] }),
  );
  assert.throws(() =>
    message({
      ...base,
      images: [{ ...metadata, contentType: "image/svg+xml" }],
    }),
  );
  assert.throws(() =>
    message({ ...base, images: [{ ...metadata, width: 5000 }] }),
  );
});

test("client upload maps server failures to image errors", async () => {
  const file = new File([new Uint8Array(4)], "a.png", { type: "image/png" });
  const fail = (status, body) => async () => Response.json(body, { status });
  await assert.rejects(
    uploadImage(
      conversation,
      file,
      "t",
      new AbortController().signal,
      fail(413, {}),
    ),
    (error) => error instanceof ImageUploadError && error.kind === "size",
  );
  await assert.rejects(
    uploadImage(
      conversation,
      file,
      "t",
      new AbortController().signal,
      fail(409, { ok: false, error: { kind: "imagesDisabled" } }),
    ),
    (error) => error.kind === "imagesDisabled",
  );
  const ok = await uploadImage(
    conversation,
    file,
    "t",
    new AbortController().signal,
    async (path, init) => {
      assert.equal(path, `/resources/conversations/${conversation}/images`);
      assert.equal(init.headers["X-CSRF-TOKEN"], "t");
      return Response.json({ ok: true, image: metadata });
    },
  );
  assert.deepEqual(ok, metadata);
});
