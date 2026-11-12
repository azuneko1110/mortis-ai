import type { ChatMessage } from "../../chat/types/chat";
import type { Conversation, ConversationState } from "../types/conversation";

export const emptyConversationState: ConversationState = {
  conversations: [],
  messages: [],
  activeConversationId: null,
};

export type ConversationAction =
  | { type: "restore"; state: ConversationState }
  | { type: "create"; conversation: Conversation }
  | { type: "select"; id: string }
  | { type: "rename"; id: string; title: string }
  | { type: "delete"; id: string }
  | { type: "addMessage"; message: ChatMessage };

export function sortConversations(
  conversations: Conversation[],
): Conversation[] {
  return [...conversations].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  );
}

export function conversationReducer(
  state: ConversationState,
  action: ConversationAction,
): ConversationState {
  switch (action.type) {
    case "restore":
      return {
        ...action.state,
        conversations: sortConversations(action.state.conversations),
      };
    case "create":
      if (
        state.conversations.some((item) => item.id === action.conversation.id)
      )
        return state;
      return {
        ...state,
        conversations: sortConversations([
          ...state.conversations,
          action.conversation,
        ]),
        activeConversationId: action.conversation.id,
      };
    case "select":
      return state.conversations.some((item) => item.id === action.id)
        ? { ...state, activeConversationId: action.id }
        : state;
    case "rename": {
      const title = action.title.trim();
      if (!title) return state;
      return {
        ...state,
        conversations: state.conversations.map((item) =>
          item.id === action.id ? { ...item, title } : item,
        ),
      };
    }
    case "delete": {
      const conversations = state.conversations.filter(
        (item) => item.id !== action.id,
      );
      return {
        conversations,
        messages: state.messages.filter(
          (item) => item.conversationId !== action.id,
        ),
        activeConversationId:
          state.activeConversationId === action.id
            ? (conversations[0]?.id ?? null)
            : state.activeConversationId,
      };
    }
    case "addMessage": {
      const message = action.message;
      if (
        !state.conversations.some(
          (item) => item.id === message.conversationId,
        ) ||
        state.messages.some((item) => item.id === message.id)
      )
        return state;
      const conversations = state.conversations.map((item) =>
        item.id === message.conversationId
          ? {
              ...item,
              updatedAt:
                message.createdAt > item.updatedAt
                  ? message.createdAt
                  : item.updatedAt,
            }
          : item,
      );
      return {
        ...state,
        messages: [...state.messages, message],
        conversations: sortConversations(conversations),
      };
    }
  }
}
