# Monochrome redesign verification

Date: 2026-11-15. Starting working tree was clean. No commit was created.

## Visual redesign and architecture

Replaced the light-only lavender theme with a neutral black/white/gray system.
`app/app.css` owns Tailwind v4 semantic tokens, with CSS-only system-dark overrides.
There is no theme library, manual setting, storage preference or external font.
The favicon also follows system appearance as a separate SVG document.

The [design-system guide](THEME.md) lists every light/dark palette value and shared
component convention. Background/foreground examples: white/#171717 in light mode,
#121212/#F5F5F5 in dark. Secondary text is #626262/#AAAAAA, input boundaries
#858585/#808080, and selected surfaces #E7E7E7/#333333. The obsolete accent-surface
token is removed in favor of explicit hover/active tokens.

Shared buttons, file controls, checkbox/radio accents, selects, options, dialogs,
backdrops, nav selection, keyboard focus and muted text now share neutral rules.
Controls use 8px radii and panels 12px. Neutral shadows are retained for elevated
menus/dialogs, removed from character cards/composer. The local system font stack
includes English/Chinese/Japanese fallbacks without network font downloads.

## Chat, character and responsive changes

Assistant messages/typing status are unframed while user messages retain soft gray
bubbles. Existing avatars, transcript widths, timestamps, composer behavior,
expression spans, streaming and Stop/Retry are unchanged. Preset icons are neutral;
user portraits retain their original pixel colors. The outlined composer and
black/white primary send button remain clear in both modes.

The existing sidebar keeps its mobile drawer, desktop collapse, navigation and
conversation menus. Selected conversations gain stronger text from existing
aria-current state; selection still has a neutral surface. Decorative icon
backplates and unnecessary welcome letter spacing are removed. Character forms,
portrait controls, memory/state/summary/lore pages and search/export menus inherit
the same tokens; no forms, routes, labels, data models or handlers are redesigned.

Dialog height/overflow is bounded while the full-height mobile drawer remains.
Desktop, tablet (768px) and mobile (390px) layouts were checked, including Chinese
forms. Existing layouts/spacing are largely retained rather than rewritten.

## Accessibility and visual evidence

Regular text/primary label token pairs meet 4.5:1; identifiable input boundaries and
focus rings meet 3:1. Browser tests resolve actual rendered RGB values, so minified
hex codes/CSS named colors cannot create false comparison failures.

| Measured pair                                      |   Light |    Dark |
| -------------------------------------------------- | ------: | ------: |
| Lowest muted-text contrast across reading surfaces |  4.93:1 |  5.44:1 |
| Input boundary / raised surface                    |  3.69:1 |  4.13:1 |
| Primary action label                               | 17.93:1 | 16.44:1 |
| Focus ring / canvas                                | 17.93:1 | 17.18:1 |

Existing accessible labels, native dialogs, keyboard navigation, focus restoration,
alerts and disabled/loading semantics remain. Color is not the only selection or
error cue. Existing reduced-motion behavior remains and no animation is added.
Token contrast and regression tests are not a complete WCAG certification.

Sixteen saved [screenshots and review notes](docs/theme-review/README.md)
include before/after chat/editor under both system appearances and final search,
portrait, lore and Chinese mobile views. The previous system-dark baseline still
shows a light UI, accurately reflecting the old implementation. Representative
images were opened and visually checked for purple remnants, low contrast,
inconsistent surfaces, excessive borders, alignment and overflow.

## Verification

| Suite                                       |  Passed | Failed | Skipped | Blocked |
| ------------------------------------------- | ------: | -----: | ------: | ------: |
| Frontend unit                               |     104 |      0 |       0 |       0 |
| Browser regression, light, retries disabled |      83 |      0 |       0 |       0 |
| Browser regression, dark, retries disabled  |      83 |      0 |       0 |       0 |
| **Total test executions**                   | **270** |  **0** |   **0** |   **0** |

TypeScript, ESLint, Prettier, translation parity and production builds pass.
Playwright builds the production bundle for each run. Existing browser suites
exercise chat/streaming/Stop/Retry, character editing/portraits, lore/state/memories,
search, actual Markdown/JSON downloads, history navigation, mobile and keyboard
accessibility. Two new theme cases verify neutral palettes, contrast, focus,
menus/search, character/portrait/lore forms, Chinese labels and responsive bounds.
No existing tests were disabled. Initial screenshot test failures caused by CSS
minification (#fff and named gray) were corrected by checking browser-resolved RGB.

Commands from frontend (Node 24):

```sh
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm i18n:check
pnpm build
pnpm exec playwright test --retries=0
E2E_COLOR_SCHEME=dark pnpm exec playwright test --retries=0
THEME_REVIEW_PHASE=after pnpm exec playwright test tests/e2e/theme.spec.ts --retries=0
```

Browser tests use local fixture data. No paid/live OpenAI/Grok calls were made.
Backend suites and fake-provider full-stack suites were not rerun for this styling
change. Backend code/schema/migrations, REST/SSE contracts, dependency versions,
translations and .env are unchanged. No unrelated development was started.

## Remaining inconsistencies and limitations

No application palette inconsistency or overflow was found in the reviewed views.
Uploaded portraits intentionally remain colored; native file dialogs, select
popups, scrollbar details and font rasterization remain platform/browser controlled.
Historical backend verification documents retain their original theme descriptions;
current frontend documentation describes the new system. Appearance follows the OS
with no manual override, as intended for this task. Verification used macOS/Chromium
with local fonts; other browsers/platforms and a full accessibility audit were not
performed. No snapshot pixel-diff baseline is required for platform-dependent fonts.

## Files modified

- `frontend/README.md`
- `frontend/app/app.css`
- `frontend/app/components/chat/WelcomeScreen.tsx`
- `frontend/app/components/common/LanguageSwitcher.tsx`
- `frontend/app/components/layout/AppLayout.tsx`
- `frontend/app/components/layout/AppSidebar.tsx`
- `frontend/app/features/characters/components/CharacterAvatar.tsx`
- `frontend/app/features/characters/components/DeleteCharacterDialog.tsx`
- `frontend/app/features/chat-archive/ChatSearchDialog.tsx`
- `frontend/app/features/chat-archive/ConversationExportButtons.tsx`
- `frontend/app/features/chat/components/ChatInput.tsx`
- `frontend/app/features/chat/components/ChatMessage.tsx`
- `frontend/app/features/chat/components/TypingIndicator.tsx`
- `frontend/app/features/conversations/components/ConversationList.tsx`
- `frontend/app/features/portraits/PortraitEditor.tsx`
- `frontend/app/routes/character-lore.tsx`
- `frontend/app/routes/character-memories.tsx`
- `frontend/app/routes/character-state.tsx`
- `frontend/app/routes/characters-detail.tsx`
- `frontend/app/routes/characters.tsx`
- `frontend/app/routes/conversation-summary.tsx`
- `frontend/playwright.config.ts`
- `frontend/public/favicon.svg`

## Files created

- `frontend/THEME.md`
- `frontend/THEME_VERIFICATION.md`
- `frontend/docs/theme-review/README.md`
- `frontend/docs/theme-review/after-dark-chat.png`
- `frontend/docs/theme-review/after-dark-editor.png`
- `frontend/docs/theme-review/after-dark-lore.png`
- `frontend/docs/theme-review/after-dark-mobile.png`
- `frontend/docs/theme-review/after-dark-portraits.png`
- `frontend/docs/theme-review/after-dark-search.png`
- `frontend/docs/theme-review/after-light-chat.png`
- `frontend/docs/theme-review/after-light-editor.png`
- `frontend/docs/theme-review/after-light-lore.png`
- `frontend/docs/theme-review/after-light-mobile.png`
- `frontend/docs/theme-review/after-light-portraits.png`
- `frontend/docs/theme-review/after-light-search.png`
- `frontend/docs/theme-review/before-dark-chat.png`
- `frontend/docs/theme-review/before-dark-editor.png`
- `frontend/docs/theme-review/before-light-chat.png`
- `frontend/docs/theme-review/before-light-editor.png`
- `frontend/tests/e2e/theme.spec.ts`

## Completion

Complete. All requested frontend checks pass. Changes remain uncommitted.
