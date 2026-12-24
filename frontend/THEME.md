# Mortis AI Mini Design System v1

The current implementation reference for Chat, Login, and Character Library.
[app/app.css](app/app.css) is the single source of runtime token values.

## Design principles

- **Quiet, character-focused, readable.** Neutral surfaces provide space for narrative content.
- **Violet is an accent, not a full-page background.** Use it to distinguish character dialogue, primary actions, and active focus.
- **Subtle structure.** Light borders, restrained corner radii, no heavy shadows, neon, or gradients.
- **Narration is editorial; dialogue is interactive.** Narration appears directly on the page; spoken dialogue appears in a violet bubble.
- **Consistency before novelty.** Prefer existing shared primitives over one-off styles.

## Theme architecture

Use Tailwind v4's existing `@theme` layer. There is no separate Tailwind config,
React Button/Input library, or new styling dependency. Shared primitives are CSS
classes applied to native buttons, links, and inputs.

CSS `prefers-color-scheme: dark` overrides semantic colors on `html`. Preserve
that mechanism; never force a white surface on a dark page. Existing neutral
tokens (`canvas`, `surface`, `primary`, `ink`, `muted`, `line`, `input-line`) still
serve the rest of the app. In particular, `surface` is **not** white and
`radius-control` remains 8px: changing either globally would restyle unrelated UI.

## Colors

Names below omit the `--color-` prefix.

| Token                           | Light                 | Dark / use                                    |
| ------------------------------- | --------------------- | --------------------------------------------- |
| `brand-primary`                 | `#7F68BB`             | Same; labeled primary actions and dialogue    |
| `brand-hover`                   | `#725BAE`             | Same                                          |
| `brand-active`                  | `#684FA5`             | Same                                          |
| `brand-soft`                    | `#9985CF`             | Same; focus and composer icons only           |
| `brand-disabled`                | `#D8D0EA`             | Same; inactive primary surface                |
| `on-brand`                      | `#FFFFFF`             | Same; full opacity                            |
| `on-brand-disabled`             | `#534567`             | Same; readable inactive text                  |
| `page`                          | `#F8F7FB`             | `#121212`; Login canvas                       |
| `card`                          | `#FFFFFF`             | `#202020`; Login and fields                   |
| `text-primary`                  | `#202024`             | `#F5F5F5`                                     |
| `text-secondary`                | `#6F6A7D`             | `#B8B1C8`; narration and Login secondary copy |
| `field-text`                    | `#35323C`             | `#E5E0EB`                                     |
| `border-subtle`                 | `#EAE7F0`             | `#39343F`                                     |
| `border-input`                  | `#DCD9E5`             | `#625C70`                                     |
| `border-input-hover`            | `#C9C4D8`             | `#82788F`                                     |
| `field-placeholder`             | `#777381`             | `#B7B2C0`                                     |
| `user-bubble` / `user-dialogue` | `#EFEFF1` / `#242424` | `#262626` / `#F5F5F5`                         |
| `composer-line`                 | `#E7E7EB`             | `#404047`                                     |

Existing `character-bubble`, `character-dialogue`, `character-narration`, and
`chat-accent` names remain semantic aliases/mappings for chat. Do not duplicate
brand hex values in components. Focus shadows are central `--shadow-field-focus`,
`--shadow-brand-focus`, and `--shadow-composer-focus` tokens.

## Shape, type, and spacing

- Radii: `dialogue` 10px, `field` 12px, `cta` 14px, `card` and `composer` 20px,
  `round` 9999px. Neutral `control` 8px and `panel` 12px remain unchanged.
- Preserve the system/CJK font stack. `text-message` is 16px/1.65 for character
  dialogue, narration, and user text; generic assistant styling stays unchanged.
- `text-auth-title` is 30px/1.3 (mobile 28px); `text-card-action` is 15px.
  Use existing `text-xl` (20px) branding, `text-sm` (14px) labels, and `text-xs`
  (12px) metadata. Labels remain medium weight, CTA text semibold.
- Tailwind's existing 4px spacing unit supplies 4/8/12/16/20/24/32/40px utilities.
  Semantic spacing tokens cover action heights (48/44px), compact CTA inset
  (18px), desktop auth padding (36px), dialogue padding (12px 16px), and the
  composer visual action size (38px). Keep approved layout gaps otherwise.

## Component adoption

- `brand-button` is the opt-in violet variant; combine with `brand-button-page`
  or `brand-button-compact`. It supports native buttons and navigation links.
  It owns hover/active/disabled/focus styles, with no border or heavy shadow.
  Login uses the page size with `rounded-field`; Library uses page/compact sizes.
  Keep actual `disabled` semantics on buttons; links remain navigation links.
- `primary-button`, `secondary-button`, `icon-button`, destructive dialogs, and
  other page controls retain their neutral styles. Never recolor by appearance
  alone. The shared StartCharacterChat defaults stay unchanged outside Library.
- `text-field` is the opt-in 48px Login field variant. Labels, autocomplete,
  validation, password reveal, and form state remain in the route. Focus replaces
  the global outline with one lavender boundary and soft ring; hover cannot
  override focus. Other inputs and native selects retain their existing styles.
- Login retains its 420px card, 36px/24px padding, existing branding, localization,
  and private sign-in flow. No registration or password-recovery links.
- Chat uses the existing expression renderer and reliable formatting conventions.
  Narration stays unboxed/italic; dialogue retains 10px corners, 12px 16px padding,
  zero paragraph edge margins, and existing internal paragraph gaps. Do not infer
  narration from punctuation or rewrite persisted text for display.
- User messages remain neutral and literal. Preserve avatar, timestamp, alignment,
  streaming presentation, and message actions. No extra message wrappers.
- Composer retains auto-height and its unified Send/Stop button. The circle stays
  38px visually with a 44px pointer area; empty Send stays neutral/disabled, and
  pending Stop retains its existing busy appearance. No cancellation logic changes.

## Accessibility and scope exceptions

White on primary violet is approximately 4.56:1; white on soft lavender is about
3.18:1. Use soft lavender behind non-text icons, not small white labels. Disabled
actions use darker muted text rather than the previous low-contrast white.
Placeholder text is also darker than the proposal's original pale placeholder.

Subtle default field borders are below 3:1 against their surface. Keep visible
labels, focus borders, and textual error announcements; do not claim universal
WCAG conformance based on palette checks. Error/success feedback and native select
conventions remain unchanged. Never globally remove focus outlines.

Maintain keyboard navigation, IME composition, Enter/Shift+Enter, autofill,
password visibility, focus restoration, and reduced-motion support. Test at 320px
and desktop widths, both color schemes, and short viewports. Physical mobile
keyboards, native password managers, and screen readers need manual review.

## Verification

From `frontend/` with Node 24 and pnpm:

```sh
pnpm typecheck
pnpm lint
pnpm format:check
pnpm i18n:check
pnpm test
pnpm build
pnpm exec playwright test tests/e2e/theme.spec.ts tests/e2e/auth.spec.ts tests/e2e/characters.spec.ts tests/e2e/narration.spec.ts tests/e2e/expression.spec.ts tests/e2e/chat.spec.ts tests/e2e/composer-action.spec.ts tests/e2e/authenticated-streaming.spec.ts
```

The default browser configuration runs the SSR app against a local mock backend;
it does not need PostgreSQL or paid providers. Store screenshots in Playwright's
ignored output directory using `test.info().outputPath(...)`.
