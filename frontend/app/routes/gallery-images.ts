import type { Route } from "./+types/gallery-images";
import { galleryCollection } from "~/lib/api/gallery.server";

export function loader({ request }: Route.LoaderArgs) {
  return galleryCollection(request);
}

export function action({ request }: Route.ActionArgs) {
  return galleryCollection(request);
}
