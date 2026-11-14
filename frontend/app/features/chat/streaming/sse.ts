export interface SseEvent {
  event: string;
  data: string;
}
// An SSE frame is independent of TCP chunks, lines and UTF-8 code points.
export async function consumeSse(
  stream: ReadableStream<Uint8Array>,
  receive: (event: SseEvent) => void | Promise<void>,
  signal?: AbortSignal,
) {
  const reader = stream.getReader(),
    decoder = new TextDecoder("utf-8", { fatal: true });
  let line = "",
    data = "",
    event = "message",
    cr = false;
  async function feed(text: string) {
    for (const char of text) {
      if (cr && char === "\n") {
        cr = false;
        continue;
      }
      cr = char === "\r";
      if (char === "\n" || char === "\r") {
        const value = line;
        line = "";
        if (value === "") {
          if (data) await receive({ event, data: data.slice(0, -1) });
          data = "";
          event = "message";
        } else if (value.startsWith("data:"))
          data += value.slice(5).replace(/^ /, "") + "\n";
        else if (value.startsWith("event:"))
          event = value.slice(6).replace(/^ /, "");
      } else line += char;
      if (line.length + data.length > 256000)
        throw Error("SSE frame too large");
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    }
  }
  const abort = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      await feed(decoder.decode(value, { stream: true }));
    }
    await feed(decoder.decode());
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    // A trailing incomplete frame is intentionally not dispatched.
  } finally {
    signal?.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
