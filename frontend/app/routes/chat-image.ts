import type { Route } from "./+types/chat-image";
import { chatImageResource } from "~/lib/api/chat-images.server";

export function loader({ params, request }: Route.LoaderArgs) {
  return chatImageResource(request, params.conversationId, params.imageId);
}

export function action({ params, request }: Route.ActionArgs) {
  return chatImageResource(request, params.conversationId, params.imageId);
}
