import { useRouteLoaderData } from "react-router";
import type { loader } from "~/routes/app-layout";

/** The signed-in account, or null for visitors. Display only: the backend decides what is allowed. */
export function useAccount() {
  return (
    useRouteLoaderData<typeof loader>("routes/app-layout")?.account ?? null
  );
}

export const useIsGuest = () => useAccount()?.role === "GUEST";
