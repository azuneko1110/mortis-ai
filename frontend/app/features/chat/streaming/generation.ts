import {
  isMode,
  readPatch,
  type PresentationMode,
  type PresentationPatch,
} from "../expression/presentation.ts";
import { consumeSse } from "./sse.ts";
import { isId, message } from "../../../lib/api/models.ts";
import type { ChatMessage } from "../types/chat";
import type { ErrorKind } from "../../../lib/api/types";
export { generationCodes, generationCode } from "./codes.ts";
import { generationCode } from "./codes.ts";
import {
  resourceFetch,
  authExpired,
  csrfInvalidEvent,
} from "../../../lib/auth/response.client.ts";
export class GenerationError extends Error {
  readonly kind: ErrorKind;
  constructor(kind: ErrorKind) {
    super(kind);
    this.kind = kind;
  }
}
export type GenerationEvent =
  | { event: "started"; user: ChatMessage; mode?: PresentationMode }
  | { event: "delta"; text: string; patch?: PresentationPatch }
  | { event: "completed"; assistant: ChatMessage }
  | { event: "error"; code: ErrorKind };
export async function generate(
  conversationId: string,
  requestId: string,
  content: string,
  signal: AbortSignal,
  receive: (event: GenerationEvent) => void | Promise<void>,
  csrfToken: string,
  confession = false,
  imageIds: readonly string[] = [],
) {
  if (!csrfToken?.trim()) throw new GenerationError("csrfInvalid");
  let response: Response;
  try {
    response = await resourceFetch("/resources/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-TOKEN": csrfToken,
      },
      body: JSON.stringify({
        conversationId,
        requestId,
        content,
        ...(confession ? { confession: true } : {}),
        ...(imageIds.length > 0 ? { imageIds } : {}),
      }),
      signal,
    });
  } catch {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    throw new GenerationError("network");
  }
  if (!response.ok) {
    if (
      response.status === 401 &&
      response.headers.get("X-Mortis-Auth") === "expired"
    )
      throw new GenerationError("unauthenticated");
    const problem: unknown = await response.json().catch(() => null);
    throw new GenerationError(
      problem && typeof problem === "object" && "code" in problem
        ? generationCode(problem.code)
        : "unavailable",
    );
  }
  if (
    !response.body ||
    !response.headers.get("content-type")?.includes("text/event-stream")
  )
    throw new GenerationError("unexpected");
  let mode: PresentationMode | undefined;
  let stable = 0,
    stableEnd = 0;
  let started = false,
    terminal = false,
    total = 0;
  try {
    await consumeSse(
      response.body,
      async (frame) => {
        if (terminal || signal.aborted) return;
        if (!["started", "delta", "completed", "error"].includes(frame.event))
          return;
        const value: unknown = JSON.parse(frame.data);
        if (
          !value ||
          typeof value !== "object" ||
          !("conversationId" in value) ||
          value.conversationId !== conversationId ||
          !("requestId" in value) ||
          value.requestId !== requestId ||
          !isId(value.requestId)
        )
          throw new GenerationError("unexpected");
        if (frame.event === "started" && !started && "userMessage" in value) {
          const user = message(value.userMessage);
          if (user.role !== "user" || user.conversationId !== conversationId)
            throw new GenerationError("unexpected");
          started = true;
          if ("presentationMode" in value) {
            if (!isMode(value.presentationMode))
              throw new GenerationError("unexpected");
            mode = value.presentationMode;
          }
          await receive({ event: "started", user, ...(mode && { mode }) });
        } else if (
          frame.event === "delta" &&
          started &&
          "text" in value &&
          typeof value.text === "string"
        ) {
          total += value.text.length;
          if (total > 16000) throw new GenerationError("outputLimit");
          if (mode) {
            let patch: PresentationPatch;
            try {
              patch = readPatch(
                "presentation" in value ? value.presentation : null,
                stable,
                stableEnd,
                total,
              );
            } catch {
              throw new GenerationError("unexpected");
            }
            if (patch.stable > stable)
              stableEnd = patch.segments[patch.stable - stable - 1].end;
            stable = patch.stable;
            await receive({ event: "delta", text: value.text, patch });
          } else {
            if ("presentation" in value)
              throw new GenerationError("unexpected");
            await receive({ event: "delta", text: value.text });
          }
        } else if (
          frame.event === "completed" &&
          started &&
          "assistantMessage" in value
        ) {
          const assistant = message(value.assistantMessage);
          if (
            assistant.role !== "assistant" ||
            assistant.conversationId !== conversationId ||
            (mode !== undefined && assistant.presentation?.mode !== mode)
          )
            throw new GenerationError("unexpected");
          terminal = true;
          await receive({ event: "completed", assistant });
        } else if (frame.event === "error" && "code" in value) {
          terminal = true;
          const code = generationCode(value.code);
          if (code === "unauthenticated") authExpired();
          if (code === "csrfInvalid" && typeof window !== "undefined")
            window.dispatchEvent(new Event(csrfInvalidEvent));
          if (
            ["cancelled", "unexpected"].includes(code) &&
            (await confirmSessionExpired(signal))
          )
            throw new GenerationError("unauthenticated");
          if (!signal.aborted) await receive({ event: "error", code });
        } else throw new GenerationError("unexpected");
      },
      signal,
    );
    if (!terminal) throw new GenerationError("interrupted");
  } catch (error) {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    if (
      (!(error instanceof GenerationError) || error.kind === "interrupted") &&
      (await confirmSessionExpired(signal))
    )
      throw new GenerationError("unauthenticated");
    throw error instanceof GenerationError
      ? error
      : new GenerationError("interrupted");
  }
}
/** A read-only confirmation distinguishes revoked sessions from generic disconnects. */
async function confirmSessionExpired(signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return false;
  try {
    const response = await fetch("/auth/me", {
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal,
    });
    const expired = response.status === 401;
    await response.body?.cancel().catch(() => {});
    if (expired && !signal.aborted) authExpired();
    return expired;
  } catch {
    return false;
  }
}
export async function cancelGeneration(
  conversationId: string,
  requestId: string,
  csrfToken: string,
  signal?: AbortSignal,
) {
  if (!csrfToken?.trim()) throw new GenerationError("csrfInvalid");
  const response = await resourceFetch("/resources/generate", {
    method: "DELETE",
    headers: { "Content-Type": "application/json", "X-CSRF-TOKEN": csrfToken },
    body: JSON.stringify({ conversationId, requestId }),
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(6000)])
      : AbortSignal.timeout(6000),
  });
  if (response.status !== 204) {
    const value: unknown = await response.json().catch(() => null);
    throw new GenerationError(
      value && typeof value === "object" && "code" in value
        ? generationCode(value.code)
        : "unavailable",
    );
  }
  return { acknowledged: true as const };
}
