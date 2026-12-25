import type { Route } from "./+types/public-portraits";
import { portraitResponse } from "~/lib/api/portrait-response.server";

export function loader({ params, request }: Route.LoaderArgs) {
  return portraitResponse(request, "/api/v1/public-characters", params);
}
