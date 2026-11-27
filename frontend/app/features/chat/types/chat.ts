import type { Presentation } from "../expression/presentation";
export type ChatRole = "user" | "assistant";

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: ChatRole;
  content: string;
  presentation?: Presentation;
  createdAt: string;
}
