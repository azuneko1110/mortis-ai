import { AppLayout } from "~/components/layout/AppLayout";
import { ChatPanel } from "~/features/chat/ChatPanel";

import { ConversationProvider } from "~/features/conversations/ConversationProvider";

export default function Home() {
  return (
    <ConversationProvider>
      <AppLayout>
        <ChatPanel />
      </AppLayout>
    </ConversationProvider>
  );
}
