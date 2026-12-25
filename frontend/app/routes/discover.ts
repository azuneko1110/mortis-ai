import { redirect } from "react-router";

/** Discover is a tab of the characters page. Keeps earlier links working. */
export function loader() {
  return redirect("/characters?tab=discover");
}
