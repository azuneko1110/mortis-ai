import type { Presentation } from "../expression/presentation";
export type ChatRole = "user" | "assistant";

/** An image the user sent; bytes are read through the chat image resource route. */
export interface ChatImage {
  id: string;
  contentType: "image/jpeg" | "image/png";
  width: number;
  height: number;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: ChatRole;
  content: string;
  presentation?: Presentation;
  images?: ChatImage[];
  createdAt: string;
}
