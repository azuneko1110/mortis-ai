# Mortis AI Design System v2

The implementation reference for every page. [app/app.css](app/app.css) is the
single source of runtime token values.

## Design principles

- **Characters lead.** Portraits and names are the largest things on a page.
- **Silver grey and one theme color.** Content lies in a light panel on a silver grey
  ground. The theme color carries actions and selection; people
  choose it in Settings, and it is violet by default.
- **Small corners.** Controls 8px, cards 12px, the content panel 16px. Only dots
  and switches are round.
- **Blocks before borders.** Set areas apart by surface color. Lines separate rows
  of text; borders belong to controls.
- **Consistency before novelty.** Prefer the shared classes below over one-off styles.

## Theme architecture

Tailwind v4 `@theme` holds the tokens; there is no separate Tailwind config.
`prefers-color-scheme: dark` overrides the semantic colors on `html`. Components
never contain brand hex values. Exceptions are illustrations (`PresetCover`) and the
mood colors in `app.css`.

## Colors

Names omit the `--color-` prefix.

| Token                 | Light                 | Dark                  | Use                              |
| --------------------- | --------------------- | --------------------- | -------------------------------- |
| `ground`              | `#F0F1F4`             | `#101113`             | Behind the panel; sidebar        |
| `canvas`              | `#FFFFFF`             | `#1A1B1E`             | Content panel                    |
| `surface`             | `#F3F4F6`             | `#25272A`             | Blocks on the canvas             |
| `page` / `card`       | `#F7F8F9` / `#FFFFFF` | `#1A1B1E` / `#25272A` | Form pages and the cards on them |
| `ink` / `muted`       | `#3F4247` / `#5D6167` | `#F0F1F3` / `#ADB0B5` | Text                             |
| `line` / `input-line` | `#DCDEE2` / `#83878D` | `#343639` / `#7A7D83` | Separators / control borders     |

These tokens change with the theme color. The values are those of gray:

| Token                                     | Light                 | Dark                  | Use                                  |
| ----------------------------------------- | --------------------- | --------------------- | ------------------------------------ |
| `brand-primary` / `on-brand`              | `#3D4144` / `#FFFFFF` | `#C3C7C9` / `#1D2022` | Main actions                         |
| `tint` / `on-tint`                        | `#D8DBE0` / `#363A3D` | `#3D4143` / `#DDE0E1` | Selection, chips, secondary actions  |
| `link`                                    | Same as `on-tint`     | Same                  | Text links                           |
| `brand-soft`, `focus`                     | `#74797D`             | `#90969A`             | Focus outlines, icons; never text    |
| `hero-from` / `hero-to`                   | `#F4F5F8` / `#CDD4DE` | `#232528` / `#43484E` | Spotlight gradient, under `ink`      |
| `character-bubble` / `character-dialogue` | `#3D4144` / `#FFFFFF` | `#565B5E` / `#FFFFFF` | Character speech, with "Match theme" |
| `user-bubble` / `user-dialogue`           | `#676C70` / `#FDFDFE` | `#E3E5E6` / `#1A1B1E` | Your messages, with "Match theme"    |

`primary` equals `brand-primary`. Text pairs keep 4.5:1, control borders and focus
outlines 3:1; `theme.spec.ts` checks the main pairs in both schemes. In a chat, the
mood replaces the accent and, with "Match theme", the character bubble, and tints
the canvas.

### Theme colors

Settings > Theme color offers five: `GRAY` `#3D4144`, `GREEN` `#35614F`, `BLUE` `#436487`, `TERRACOTTA` `#A04E33`, `VIOLET` `#7F68BB` (light
`brand-primary`). The choice is saved in the `mortis-ai.theme` cookie, and the server
writes it to `<html data-theme>`, so the first paint has the right color.

To add one: add the name to `app/features/theme/theme.ts`, its token set to both
`[data-theme]` blocks and a `.theme-swatch` color in `app.css`, and its label to both
locales. `theme-color.spec.ts` checks the contrast of every theme. Backgrounds and text
colors never depend on the theme.

### Bubble colors

Settings > Chat has one choice for characters' bubbles, light violet by default, and one
for the reader's, light green by default. Both offer six dark colors with white text, their
light partners with charcoal text (`#1F2225`), and `AUTO` ("Match theme"), which uses the
theme's `--theme-*-bubble`. The choices are saved in the `mortis-ai.character-bubble` and
`mortis-ai.user-bubble` cookies and set as custom properties on `<html>`. The mood colors
the character's bubble only with `AUTO`.

To add one: add the name to `bubbleColors` in `theme.ts` (`LIGHT_` gives it charcoal text),
its `--bubble-*` value to `app.css`, and its label to both locales.

## Type

- Text uses the device's interface font: San Francisco with PingFang SC on Apple
  devices, Segoe UI with Microsoft YaHei on Windows. No Chinese font is downloaded.
- Weights stop at 600: regular for text, `font-medium` (500) for controls and links,
  `font-bold` (600) for headings and the current item.
- `font-display` (Bricolage Grotesque) is for the wordmark.
- `page-title` is 34px/600 (28px on phones); section titles are 18–20px bold; message
  text is 16px/1.75; visual novel dialogue is 18px/1.8 and its
  narration 15px.
- Character display names use `displaySize(name)`, which shrinks long names. The library's
  spotlight caps them at 56px (44px on phones).

## Shared classes and components

- **Actions:** `primary-button` for the main action (`brand-button` adds its disabled
  and focus styles, `brand-button-page` the 48px size), `secondary-button` outlined,
  `soft-button` tinted, `icon-button` for icons.
- **One choice of a few:** `segmented` with `segmented-item` for links and tabs, the
  `Segmented` component for radio buttons. Longer lists use `Select`.
- **Blocks:** `tile` on the canvas; `bg-card` on `bg-page`. `chip` for short status.
- **Characters:** `CharacterAvatar` for small squares, `CharacterPicture` to fill a
  cover, `CharacterCard` in grids. Without a portrait they show the preset's
  `PresetCover`. `MoodChip` loads mood and stage by itself and stays empty on failure.
- **Fields:** `text-field`, and the scoped editor, lore, memory and state fields.
- **Navigation:** `sidebar-action` on the ground; links are `muted`, the current
  page is canvas-colored with `ink` text.

## Layout

- From 768px: sidebar on the ground, content in one rounded panel. The shell header
  takes the page's color.
- Phones: the main pages lie directly on the ground with a floating bottom navigation;
  other pages fill the screen and have a back link.
- Visual novel chat: a narrow column holds the portrait, name, mood, relationship stage and
  affection (familiarity while romance is off); the header sits above the story only. The story is plain text in
  a 42rem column and fades out under the header. Times appear on hover or focus, and always
  on touch screens. Phones show the story without the stage.

## Accessibility

Keep 44px pointer areas, visible focus, textual errors, native form semantics, IME
composition, Enter/Shift+Enter, focus restoration, reduced motion and 16px inputs on
phones. Never remove focus outlines globally. Icon-only buttons need an `aria-label`.
Test at 320px and desktop widths, in both color schemes and short viewports. Physical
mobile keyboards, password managers and screen readers need manual review.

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
