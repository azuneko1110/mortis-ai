# Modern minimalist monochrome

Mortis AI uses neutral black, white and gray with shared semantic Tailwind v4
colors. This is a visual system: message/expression rendering, navigation, forms,
search/export, streaming, Stop/Retry and backend contracts are unchanged.

## Appearance and tokens

`app/app.css` owns the palette in `@theme`. Light is the default; a CSS
`prefers-color-scheme: dark` media query overrides the same variables on `html`.
There is no theme dependency, JavaScript provider, manual toggle or persisted theme
preference. System appearance changes apply immediately, including native controls
through `color-scheme`. The previous interface was light-only even when the OS
requested dark mode; baseline dark screenshots deliberately show that old behavior.

| Token (`--color-…`) | Light   | Dark    | Purpose                             |
| ------------------- | ------- | ------- | ----------------------------------- |
| `canvas`            | #FFFFFF | #121212 | App/chat background                 |
| `surface`           | #FAFAFA | #171717 | Quiet secondary surfaces            |
| `sidebar`           | #F5F5F5 | #171717 | Desktop/mobile navigation           |
| `surface-raised`    | #FFFFFF | #202020 | Inputs, menus and dialogs           |
| `hover`             | #F0F0F0 | #262626 | Enabled control/navigation hover    |
| `active`            | #E7E7E7 | #333333 | Selection and pressed states        |
| `ink`               | #171717 | #F5F5F5 | Primary text/icons                  |
| `muted`             | #626262 | #AAAAAA | Secondary text and placeholders     |
| `primary`           | #171717 | #F5F5F5 | Primary actions/checkbox accent     |
| `primary-hover`     | #333333 | #DDDDDD | Primary action hover                |
| `on-primary`        | #FFFFFF | #171717 | Primary action text                 |
| `line`              | #E5E5E5 | #303030 | Decorative dividers/card boundaries |
| `input-line`        | #858585 | #808080 | Identifiable control boundaries     |
| `focus`             | #171717 | #F5F5F5 | Keyboard outlines                   |
| `user-bubble`       | #F0F0F0 | #262626 | User message surface                |
| `assistant-bubble`  | #FFFFFF | #121212 | Assistant text on the chat canvas   |
| `overlay`           | #000000 | #000000 | Shared 50% dialog scrim             |

Use existing utilities (`bg-canvas`, `text-muted`, `border-input-line`, etc.).
The old `accent-surface` token has been removed; use `hover` for hover and `active`
for selected/pressed states. Do not add hexadecimal colors to components. The
favicon uses the custom transparent character image at `public/mortis.png`, served
unchanged in both appearances.

## Component conventions

- Controls use 8px radii by default; shared selects and character text fields use
  10px. Panels and bubbles use 12px. Existing Tailwind spacing and
  content widths remain intact. Menus/dialogs keep a restrained neutral shadow;
  composer and character cards use borders without floating-card shadows.
- `.primary-button`, `.secondary-button`, `.icon-button`, `.conversation-item`
  centralize interaction styling. Hover/pressed/disabled states use semantic tokens.
  Existing pending labels, disabled submission guards and confirmations remain.
- Inputs, textareas and selects inherit neutral text/surfaces. Placeholders are
  readable muted text; native checkboxes/radios use the primary accent, and file
  selection buttons receive the same border, radius and typography conventions.
  Options explicitly receive a foreground/background for dark native menus.
- Borders between sections are subtle. Actual form control boundaries use the
  stronger `input-line`; `line` is not intended as a 3:1 focus/control indicator.
- The sidebar retains its desktop collapse/mobile drawer and all navigation.
  Current conversations use a neutral selected surface and stronger text weight
  based on the existing `aria-current`. Navigation never depends only on color.
- User messages remain soft neutral bubbles. Assistant messages and typing status
  are unframed, with the existing avatars, expression spans and text widths intact.
  The composer is a simple outlined surface with a visible focus-within state.
- Preset avatars are neutral outlined icons. Uploaded portraits retain their
  original colors; theme styling does not edit or desaturate user image content.
- Character forms, memories, state, lore, summaries, portrait management, search and
  export use the same tokens/controls. No new sections, collapsible forms, text,
  translation keys, data models or rendering behavior are introduced.

### Native dropdowns and character settings

Use `components/common/Select.tsx` for dropdowns. It forwards native select props,
labels, values and keyboard semantics, while a noninteractive 16px chevron sits
16px from the right edge. The select reserves 44px right padding, is 40px high,
and uses a restrained visible keyboard outline. Its `className` controls wrapper
layout; native control styling stays centralized. Native popup rendering remains
browser/OS controlled.

Character create/edit forms hide the legacy avatar selector while retaining the
existing avatar value in form state/API submissions for fallback compatibility.
New characters use the existing null default. Existing portrait management remains
the image control. Expression settings use a labelled section, responsive control
grid and compact monologue row; the helper distinguishes fictional thoughts from
private model reasoning. No setting values or prompt behavior are changed.

### Minimal chat shell

The desktop sidebar's subtle right border is the only persistent structural
separator. Sidebar/header/footer and mobile drawer headers use spacing instead of
horizontal rules; controls, cards, dialogs and menus keep their functional borders.
The mobile drawer does not carry the desktop divider.

The single 64px shell header combines the sidebar toggle, DEFAULT character
portrait/name (or generic conversation title), and the existing conversation menu.
`ConversationList` supports an actions-only header rendering, reusing the same
rename/delete dialogs, focus restoration and export controls as the sidebar.
Conversation summary is available inside both conversation action menus, without
a separate link or character bar above the messages. Message bubbles and typing
status continue using optional current expression portraits; header identity uses
DEFAULT with the existing preset fallback. The compact composer is unchanged.

## Typography, accessibility and responsiveness

The local system sans-serif stack includes fallbacks for English, Simplified Chinese
and Japanese (`Noto Sans`, `Noto Sans CJK SC`, `PingFang SC`, `Hiragino Sans`,
`Microsoft YaHei`). These are fallbacks to installed fonts, not downloads. Existing
body sizes/line heights and heading hierarchy remain. Decorative letter spacing and
filled icon backplates have been reduced.

Both themes target WCAG AA contrast: regular ink/muted text and primary-button
labels are checked at **4.5:1 or higher** on every shared reading surface; input
boundaries and keyboard focus are checked at **3:1 or higher** on their adjacent
surfaces. These token checks complement keyboard/browser tests; they are not a full
WCAG conformance audit. Native controls, uploaded imagery and platform font rendering
can vary. Existing alerts retain readable text/role and neutral boundaries, so errors do
not rely on a red color alone. Existing labels, accessible
names, focus restoration, modal behavior and disabled semantics are preserved.

Keyboard outlines remain visible for links, buttons, disclosures and controls.
The existing message-target highlight/reduced-motion behavior remains; no new
animation or decorative effect is introduced. Existing transitions are motion-safe.
Dialog heights are bounded with scrolling; the mobile navigation drawer preserves
its full-height exception. Desktop, 768px tablet and 390px mobile layouts are checked,
including long forms and Chinese labels. No mobile navigation redesign is added.

## Verification and visual review

```sh
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm build
pnpm i18n:check
pnpm exec playwright test --retries=0
E2E_COLOR_SCHEME=dark pnpm exec playwright test --retries=0
```

`E2E_COLOR_SCHEME` changes only the test browser's system appearance. The two
`theme.spec.ts` tests explicitly check both palettes, browser-resolved colors,
contrast, focus outlines, menus, search, character/portrait forms, lore, Chinese
labels, tablet and mobile overflow. Existing suites exercise downloads, streaming,
Stop/Retry and keyboard dialogs under both full-suite appearances.

Before/after captures and review notes are in
[docs/theme-review/README.md](docs/theme-review/README.md). Re-capture after images
with `THEME_REVIEW_PHASE=after pnpm exec playwright test tests/e2e/theme.spec.ts`.
Do not overwrite the historical before images using the new stylesheet.
