import { AppLayout } from "~/components/layout/AppLayout";
import { ChatPanel } from "~/features/chat/ChatPanel";

export default function Home() {
  return (
    <AppLayout>
      <ChatPanel />
    </AppLayout>
  );
}
