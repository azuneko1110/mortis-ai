import type { Route } from "./+types/generate";
import { generationAction } from "../lib/api/generation.server.ts";
export function action({ request }: Route.ActionArgs) {
  return generationAction(request);
}
