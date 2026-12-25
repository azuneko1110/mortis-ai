/** Pages of the bottom navigation. They show their own title instead of the header on phones. */
export const isTopLevel = (pathname: string) =>
  /^\/(chats|characters|gallery|settings)\/?$/.test(pathname);

/** Where the back link of every other page leads on phones. */
export function backTarget(pathname: string) {
  const [, root, id, child] = pathname.split("/");
  if (root === "characters" && id && child)
    return { to: `/characters/${id}`, label: "header.back" } as const;
  if (root === "characters")
    return { to: "/characters", label: "characters.backToLibrary" } as const;
  if (root === "discover")
    return {
      to: "/characters?tab=discover",
      label: "publicCharacters.back",
    } as const;
  if (root === "conversations" && id)
    return { to: `/?conversation=${id}`, label: "header.back" } as const;
  if (root === "import")
    return { to: "/settings", label: "header.back" } as const;
  return { to: "/chats", label: "header.backToChats" } as const;
}
