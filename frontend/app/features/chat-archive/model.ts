export type SearchHit = {
  messageId: string;
  conversationId: string;
  conversationTitle: string;
  characterId: string | null;
  characterName: string | null;
  messageRole: "USER" | "ASSISTANT";
  createdAt: string;
  previewText: string;
};
export type SearchPage = { results: SearchHit[]; nextCursor: string | null };
export type SearchScope = "CURRENT_CONVERSATION" | "ALL_CONVERSATIONS";
export const maxExportBytes = 64 * 1024 * 1024;
const id = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export function searchPage(value: unknown): SearchPage {
  const page = value as SearchPage;
  if (
    !page ||
    !Array.isArray(page.results) ||
    page.results.length > 50 ||
    !(
      page.nextCursor === null ||
      (typeof page.nextCursor === "string" && page.nextCursor.length <= 512)
    )
  )
    throw new Error("Invalid search page");
  const results = page.results.map((hit) => {
    if (
      !id(hit.messageId) ||
      !id(hit.conversationId) ||
      !(hit.characterId === null || id(hit.characterId)) ||
      typeof hit.conversationTitle !== "string" ||
      !(hit.characterName === null || typeof hit.characterName === "string") ||
      !["USER", "ASSISTANT"].includes(hit.messageRole) ||
      !Number.isFinite(Date.parse(hit.createdAt)) ||
      typeof hit.previewText !== "string" ||
      [...hit.previewText].length > 220
    )
      throw new Error("Invalid search hit");
    return {
      messageId: hit.messageId,
      conversationId: hit.conversationId,
      conversationTitle: hit.conversationTitle,
      characterId: hit.characterId,
      characterName: hit.characterName,
      messageRole: hit.messageRole,
      createdAt: hit.createdAt,
      previewText: hit.previewText,
    };
  });
  return { results, nextCursor: page.nextCursor };
}
export function jumpUrl(hit: Pick<SearchHit, "conversationId" | "messageId">) {
  if (!id(hit.conversationId) || !id(hit.messageId))
    throw new Error("Invalid target");
  return `/?conversation=${hit.conversationId}&message=${hit.messageId}`;
}
export function mergeHits(previous: SearchHit[], next: SearchHit[]) {
  return [
    ...new Map(
      [...previous, ...next].map((hit) => [hit.messageId, hit]),
    ).values(),
  ];
}
export function searchParams(
  query: string,
  scope: SearchScope,
  conversation: string | null,
  cursor?: string | null,
) {
  const q = query.trim();
  if (
    !q ||
    [...q].length > 200 ||
    !["CURRENT_CONVERSATION", "ALL_CONVERSATIONS"].includes(scope) ||
    (scope === "CURRENT_CONVERSATION" && !id(conversation))
  )
    throw new Error("Invalid search");
  const params = new URLSearchParams({ q, scope });
  if (scope === "CURRENT_CONVERSATION")
    params.set("conversationId", conversation!);
  if (cursor) params.set("cursor", cursor);
  return params;
}
export function exportFilename(id: string, format: "markdown" | "json") {
  return `mortis-conversation-${id}.${format === "json" ? "json" : "md"}`;
}
