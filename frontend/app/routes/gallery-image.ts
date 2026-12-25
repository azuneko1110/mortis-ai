import type { Route } from "./+types/gallery-image";
import { galleryResource } from "~/lib/api/gallery.server";

export function loader({ params, request }: Route.LoaderArgs) {
  return galleryResource(request, params.imageId);
}

export function action({ params, request }: Route.ActionArgs) {
  return galleryResource(request, params.imageId);
}
