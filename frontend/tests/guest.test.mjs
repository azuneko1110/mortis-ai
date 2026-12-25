import test from "node:test";
import assert from "node:assert/strict";
import { createApiClient } from "../app/lib/api/client.server.ts";
import { user } from "../app/lib/auth/resources.server.ts";
import { publicCharactersApi } from "../app/lib/api/public-characters.server.ts";

const id = "12345678-1234-1234-1234-123456789012";
const guest = {
  id,
  email: null,
  displayName: "Guest",
  role: "GUEST",
  status: "ACTIVE",
  guestReplies: { limit: 10, remaining: 7 },
};

async function withFetch(t, respond, run) {
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: new URL(url), headers: new Headers(options.headers) });
    return respond();
  };
  return { value: await run().catch((error) => error), calls };
}

test("only a guest account may lack an email, and it states its allowance", () => {
  assert.deepEqual(user(guest).guestReplies, { limit: 10, remaining: 7 });
  assert.throws(() => user({ ...guest, email: "guest@example.test" }));
  assert.throws(() => user({ ...guest, guestReplies: undefined }));
  assert.throws(() => user({ ...guest, role: "MEMBER" }));
});

test("the client address reaches the backend only when the server set it", async (t) => {
  for (const address of ["203.0.113.7", null]) {
    const request = new Request("http://localhost/", {
      headers: address ? { "X-Mortis-Client-IP": address } : {},
    });
    const { calls } = await withFetch(
      t,
      () => Response.json({}),
      () => createApiClient(request).request("/api/v1/x", (value) => value),
    );
    assert.equal(calls[0].headers.get("X-Mortis-Client-IP"), address);
  }
});

test("a full guest account is reported as such", async (t) => {
  const client = createApiClient(new Request("http://localhost/"));
  const { value } = await withFetch(
    t,
    () => Response.json({ code: "guest_storage_limit" }, { status: 409 }),
    () =>
      publicCharactersApi.chat(
        client,
        id,
        "Luna",
        new AbortController().signal,
      ),
  );
  assert.equal(value.kind, "guestStorageLimit");
});
