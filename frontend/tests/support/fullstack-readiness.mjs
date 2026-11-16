export async function verifyAccounts(plan, accounts, fetch = globalThis.fetch) {
  const origin = `http://127.0.0.1:${plan.ports.frontend}`;
  async function identity(account) {
    let cookie = "";
    const call = async (path, options = {}) => {
      const response = await fetch(origin + path, {
        ...options,
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        headers: { Cookie: cookie, ...options.headers },
      });
      const session = response.headers
        .getSetCookie()
        .find((value) => value.startsWith("MORTIS_SESSION="));
      if (session) cookie = session.split(";")[0];
      return response;
    };
    const initial = await call("/auth/csrf");
    if (
      initial.status !== 200 ||
      !initial.headers.get("Cache-Control")?.includes("no-store")
    )
      throw new Error("Auth resource readiness failed.");
    const csrf = await initial.json();
    if (
      !cookie ||
      typeof csrf.token !== "string" ||
      csrf.headerName !== "X-CSRF-TOKEN"
    )
      throw new Error("Initial CSRF contract failed.");
    const before = cookie;
    const login = await call("/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-TOKEN": csrf.token,
      },
      body: JSON.stringify({
        email: account.email,
        password: account.password,
      }),
    });
    if (login.status !== 200) throw new Error("Fixture login failed.");
    const profile = await login.json();
    if (
      profile.email !== account.email ||
      profile.status !== "ACTIVE" ||
      typeof profile.id !== "string" ||
      cookie === before
    )
      throw new Error("Fixture identity or session rotation failed.");
    const refreshed = await (await call("/auth/csrf")).json();
    if (
      typeof refreshed.token !== "string" ||
      refreshed.headerName !== "X-CSRF-TOKEN"
    )
      throw new Error("Refreshed CSRF contract failed.");
    return { call, token: refreshed.token, profile };
  }
  const a = await identity(accounts[0]),
    b = await identity(accounts[1]);
  if (
    a.profile.id === b.profile.id ||
    a.profile.role !== "ADMIN" ||
    b.profile.role !== "MEMBER"
  )
    throw new Error("Independent test identities were not provisioned.");
  const created = await a.call("/resources/mutations", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-TOKEN": a.token },
    body: JSON.stringify({
      operation: "character.create",
      input: {
        name: "Isolated A fixture",
        description: "",
        personality: "",
        systemPrompt: "",
        avatar: null,
      },
    }),
  });
  if (created.status !== 200) throw new Error("Owned fixture setup failed.");
  const character = (await created.json()).value;
  const conversation = await a.call("/resources/mutations", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-TOKEN": a.token },
    body: JSON.stringify({
      operation: "conversation.create",
      title: "Isolated A conversation",
      characterId: character.id,
    }),
  });
  if (conversation.status !== 200)
    throw new Error("Owned conversation setup failed.");
  const id = (await conversation.json()).value.id;
  const owned = await a.call(
    `/resources/conversations/${id}/export?format=json`,
  );
  if (owned.status !== 200)
    throw new Error("Account A fixture ownership failed.");
  await owned.body?.cancel();
  if (
    (await b.call(`/resources/conversations/${id}/export?format=json`))
      .status !== 404
  )
    throw new Error("Disposable ownership readiness failed.");
  for (const client of [a, b]) {
    const response = await client.call("/auth/me");
    if (
      response.status !== 200 ||
      (await response.json()).id !== client.profile.id
    )
      throw new Error("Session readiness failed.");
  }
  return { characterId: character.id, conversationId: id };
}

// Checks only public readiness resources, never private feature APIs.
export async function waitForReady(
  url,
  validate,
  child,
  {
    fetch = globalThis.fetch,
    now = Date.now,
    pause = (ms) => new Promise((done) => setTimeout(done, ms)),
    timeout = 60000,
  } = {},
) {
  const deadline = now() + timeout;
  while (now() < deadline) {
    if (child && (child.exitCode !== null || child.signalCode !== null))
      throw new Error("Disposable service exited before readiness.");
    try {
      const response = await fetch(url, {
        redirect: "error",
        signal: AbortSignal.timeout(1000),
      });
      const ready = await validate(response);
      if (!response.bodyUsed) await response.body?.cancel();
      if (ready) return;
    } catch {
      /* A failed probe never authorizes a mutation. */
    }
    await pause(200);
  }
  throw new Error("Disposable service readiness timed out.");
}
