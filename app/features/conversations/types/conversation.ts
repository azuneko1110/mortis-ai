import type { ChatMessage } from "../../chat/types/chat";

export interface Conversation {
  id: string;
  title: string;
  characterId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationState {
  conversations: Conversation[];
  messages: ChatMessage[];
  activeConversationId: string | null;
}
