import type { Route } from "./+types/auth-me";
import { authResource } from "../lib/auth/resources.server.ts";

export function loader({ request }: Route.LoaderArgs) {
  return authResource(request, "me");
}
export function action({ request }: Route.ActionArgs) {
  return authResource(request, "me");
}
