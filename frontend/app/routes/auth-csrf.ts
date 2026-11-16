import type { Route } from "./+types/auth-csrf";
import { authResource } from "../lib/auth/resources.server.ts";

export function loader({ request }: Route.LoaderArgs) {
  return authResource(request, "csrf");
}
export function action({ request }: Route.ActionArgs) {
  return authResource(request, "csrf");
}
