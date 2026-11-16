import type { Route } from "./+types/auth-login";
import { authResource } from "../lib/auth/resources.server.ts";

export function loader({ request }: Route.LoaderArgs) {
  return authResource(request, "login");
}
export function action({ request }: Route.ActionArgs) {
  return authResource(request, "login");
}
