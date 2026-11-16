import type { ApiClient } from "./client.server";
import { apiRequest } from "./client.server";
import { importReceipt } from "../../features/legacy-import/receipt";
import type { LegacySnapshot } from "../../features/legacy-import/snapshot";
export function importLegacySnapshot(
  snapshot: LegacySnapshot,
  signal?: AbortSignal,
  client?: ApiClient,
) {
  return (client?.request ?? apiRequest)(
    "/api/v1/imports/legacy",
    (value) => importReceipt(value, snapshot),
    {
      method: "POST",
      body: snapshot,
      signal,
    },
  );
}
