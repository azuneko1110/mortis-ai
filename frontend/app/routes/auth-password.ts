import type { Route } from "./+types/auth-password";
import { authResource } from "../lib/auth/resources.server.ts";

export function loader({ request }: Route.LoaderArgs) {
  return authResource(request, "password");
}
export function action({ request }: Route.ActionArgs) {
  return authResource(request, "password");
}
