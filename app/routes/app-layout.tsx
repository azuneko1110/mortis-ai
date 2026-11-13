import { Outlet } from "react-router";
import { AppLayout } from "~/components/layout/AppLayout";
import { CharacterProvider } from "~/features/characters/CharacterProvider";
import { ConversationProvider } from "~/features/conversations/ConversationProvider";

export default function ApplicationLayout() {
  return (
    <ConversationProvider>
      <CharacterProvider>
        <AppLayout>
          <Outlet />
        </AppLayout>
      </CharacterProvider>
    </ConversationProvider>
  );
}
