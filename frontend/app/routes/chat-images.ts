import type { Route } from "./+types/chat-images";
import { chatImageUpload } from "~/lib/api/chat-images.server";

export function action({ params, request }: Route.ActionArgs) {
  return chatImageUpload(request, params.conversationId);
}
