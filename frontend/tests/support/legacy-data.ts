export function legacyData() {
  const at = "2026-11-12T12:00:00.000Z";
  return {
    characters: {
      version: 1,
      characters: [
        {
          id: "old-character",
          name: "Legacy Luna",
          description: "From this browser / 来自浏览器",
          avatar: "moon",
          personality: "Kind",
          systemPrompt: "<script>Literal</script>",
          createdAt: at,
          updatedAt: at,
        },
      ],
    },
    history: {
      version: 1,
      conversations: [
        {
          id: "old-chat",
          title: "Legacy conversation",
          characterId: "old-character",
          createdAt: at,
          updatedAt: at,
        },
        {
          id: "generic",
          title: "Empty legacy chat",
          characterId: null,
          createdAt: at,
          updatedAt: at,
        },
      ],
      messages: [
        {
          id: "old-user",
          conversationId: "old-chat",
          role: "user",
          content: "Legacy user / 你好",
          createdAt: at,
        },
        {
          id: "old-assistant",
          conversationId: "old-chat",
          role: "assistant",
          content: "Legacy assistant",
          createdAt: at,
        },
      ],
      activeConversationId: "old-chat",
    },
  };
}
