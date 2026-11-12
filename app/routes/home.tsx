import { ChatInput } from "~/components/chat/ChatInput";
import { WelcomeScreen } from "~/components/chat/WelcomeScreen";
import { AppLayout } from "~/components/layout/AppLayout";

export default function Home() {
  return (
    <AppLayout>
      <WelcomeScreen />
      <ChatInput />
    </AppLayout>
  );
}
