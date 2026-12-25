import type { Route } from "./+types/auth-guest";
import { authResource } from "../lib/auth/resources.server.ts";

export function loader({ request }: Route.LoaderArgs) {
  return authResource(request, "guest");
}
export function action({ request }: Route.ActionArgs) {
  return authResource(request, "guest");
}
