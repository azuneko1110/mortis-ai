import {
  type RouteConfig,
  index,
  layout,
  route,
} from "@react-router/dev/routes";

export default [
  route("login", "routes/login.tsx"),
  route("auth/csrf", "routes/auth-csrf.ts"),
  route("auth/login", "routes/auth-login.ts"),
  route("auth/guest", "routes/auth-guest.ts"),
  route("auth/me", "routes/auth-me.ts"),
  route("auth/logout", "routes/auth-logout.ts"),
  route("auth/password", "routes/auth-password.ts"),
  route(
    "resources/character-reset/:characterId",
    "routes/character-reset-preview.ts",
  ),
  route(
    "resources/conversations/:conversationId/window",
    "routes/conversation-window.ts",
  ),
  route("resources/navigation/:kind", "routes/navigation.ts"),
  route("resources/chat-search", "routes/chat-search.ts"),
  route(
    "resources/character-state/:characterId",
    "routes/character-state-read.ts",
  ),
  route(
    "resources/conversations/:conversationId/export",
    "routes/conversation-export.ts",
  ),
  route(
    "resources/conversations/:conversationId/images",
    "routes/chat-images.ts",
  ),
  route(
    "resources/conversations/:conversationId/images/:imageId",
    "routes/chat-image.ts",
  ),
  route("resources/portraits/:characterId/:expression", "routes/portraits.ts"),
  route(
    "resources/public-portraits/:characterId/:expression",
    "routes/public-portraits.ts",
  ),
  route("resources/gallery", "routes/gallery-images.ts"),
  route("resources/gallery/:imageId", "routes/gallery-image.ts"),
  route("resources/generate", "routes/generate.ts"),
  route("resources/mutations", "routes/mutations.ts"),
  route("discover", "routes/discover.ts"),
  layout("routes/app-layout.tsx", [
    index("routes/home.tsx"),
    route("chats", "routes/chats.tsx"),
    route("gallery", "routes/gallery.tsx"),
    route("discover/:characterId", "routes/public-character.tsx"),
    route("settings", "routes/settings.tsx"),
    route(
      "conversations/:conversationId/summary",
      "routes/conversation-summary.tsx",
    ),
    route("import", "routes/legacy-import.tsx"),
    route("characters", "routes/characters.tsx"),
    route("characters/new", "routes/characters-new.tsx"),
    route("characters/:characterId", "routes/characters-detail.tsx"),
    route("characters/:characterId/lore", "routes/character-lore.tsx"),
    route("characters/:characterId/memories", "routes/character-memories.tsx"),
    route("characters/:characterId/state", "routes/character-state.tsx"),
    route("characters/:characterId/edit", "routes/characters-edit.tsx"),
  ]),
] satisfies RouteConfig;
