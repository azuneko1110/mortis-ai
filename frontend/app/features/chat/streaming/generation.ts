import { consumeSse } from "./sse.ts";
import { isId, message } from "../../../lib/api/models.ts";
import type { ChatMessage } from "../types/chat";
import type { ErrorKind } from "../../../lib/api/types";
export const generationCodes = [
  "configuration",
  "authentication",
  "providerUnavailable",
  "quotaExceeded",
  "modelUnavailable",
  "permissionDenied",
  "providerRequest",
  "rateLimited",
  "timeout",
  "network",
  "unavailable",
  "validation",
  "notFound",
  "busy",
  "interrupted",
  "unexpected",
  "cancelled",
  "stale",
  "outputLimit",
  "refused",
] as const;
export function generationCode(v: unknown): ErrorKind {
  return generationCodes.some((code) => code === v)
    ? (v as ErrorKind)
    : "unexpected";
}
export class GenerationError extends Error {
  readonly kind: ErrorKind;
  constructor(kind: ErrorKind) {
    super(kind);
    this.kind = kind;
  }
}
export type GenerationEvent =
  | { event: "started"; user: ChatMessage }
  | { event: "delta"; text: string }
  | { event: "completed"; assistant: ChatMessage }
  | { event: "error"; code: ErrorKind };
export async function generate(
  conversationId: string,
  requestId: string,
  content: string,
  signal: AbortSignal,
  receive: (event: GenerationEvent) => void | Promise<void>,
) {
  const response = await fetch("/resources/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId, requestId, content }),
    signal,
  });
  if (!response.ok) {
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
  let started = false,
    terminal = false,
    total = 0;
  await consumeSse(
    response.body,
    async (frame) => {
      if (terminal) return;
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
        await receive({ event: "started", user });
      } else if (
        frame.event === "delta" &&
        started &&
        "text" in value &&
        typeof value.text === "string"
      ) {
        total += value.text.length;
        if (total > 16000) throw new GenerationError("outputLimit");
        await receive({ event: "delta", text: value.text });
      } else if (
        frame.event === "completed" &&
        started &&
        "assistantMessage" in value
      ) {
        const assistant = message(value.assistantMessage);
        if (
          assistant.role !== "assistant" ||
          assistant.conversationId !== conversationId
        )
          throw new GenerationError("unexpected");
        terminal = true;
        await receive({ event: "completed", assistant });
      } else if (frame.event === "error" && "code" in value) {
        terminal = true;
        await receive({ event: "error", code: generationCode(value.code) });
      } else throw new GenerationError("unexpected");
    },
    signal,
  );
  if (!terminal) throw new GenerationError("interrupted");
}
export async function cancelGeneration(
  conversationId: string,
  requestId: string,
) {
  await fetch("/resources/generate", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId, requestId }),
    keepalive: true,
    signal: AbortSignal.timeout(5000),
  });
}
