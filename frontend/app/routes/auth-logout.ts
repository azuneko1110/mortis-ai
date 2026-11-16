import type { Route } from "./+types/auth-logout";
import { authResource } from "../lib/auth/resources.server.ts";

export function loader({ request }: Route.LoaderArgs) {
  return authResource(request, "logout");
}
export function action({ request }: Route.ActionArgs) {
  return authResource(request, "logout");
}
