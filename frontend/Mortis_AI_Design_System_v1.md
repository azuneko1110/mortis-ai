# Mortis AI — Mini Design System v1.0

**Status:** Proposed visual specification based on the current Chat, Login, and Character Library design decisions.  
**Scope:** Primarily light theme; tokens and component conventions for the existing frontend.  
**Objective:** Consistency without a redesign or feature changes.

## 1. Design philosophy

- **Quiet, character-focused, readable.** Neutral surfaces provide space for narrative content.
- **Violet is an accent, not a full-page background.** Use it to distinguish character dialogue, primary actions, and active focus.
- **Subtle structure.** Light borders, restrained corner radii, no heavy shadows, neon, or gradients.
- **Narration is editorial; dialogue is interactive.** Narration appears directly on the page; spoken dialogue appears in a violet bubble.
- **Consistency before novelty.** Prefer existing shared primitives over one-off styles.

## 2. Color foundations

| Proposed token           | Hex       | Intended role                                                             |
| ------------------------ | --------- | ------------------------------------------------------------------------- |
| `--color-brand-primary`  | `#7F68BB` | Primary CTA backgrounds, character dialogue bubbles                       |
| `--color-brand-hover`    | `#725BAE` | Primary button hover                                                      |
| `--color-brand-active`   | `#684FA5` | Primary button pressed state                                              |
| `--color-brand-soft`     | `#9985CF` | Composer icon button, light accents, input focus border                   |
| `--color-brand-disabled` | `#D8D0EA` | Disabled primary button background                                        |
| `--color-page`           | `#F8F7FB` | Light page canvas where appropriate                                       |
| `--color-surface`        | `#FFFFFF` | Cards, inputs, composer                                                   |
| `--color-text-primary`   | `#202024` | Titles and body text on white                                             |
| `--color-text-secondary` | `#6F6A7D` | Subtitles, explanatory text, narration                                    |
| `--color-border-subtle`  | `#EAE7F0` | Card borders and subtle separators                                        |
| `--color-border-input`   | `#DCD9E5` | Default field border; _soft aesthetic, requires accessibility inspection_ |
| `--color-bubble-user`    | `#EFEFF1` | User message background                                                   |
| `--color-text-user`      | `#242424` | User message text                                                         |
| `--color-text-on-brand`  | `#FFFFFF` | Text on `brand-primary`                                                   |

**Accessibility notes** (WCAG contrast, approximate):

- White on `#7F68BB` = **4.56:1** — passes AA normal text, with a small margin. Keep text at full opacity.
- White on `#9985CF` = **3.18:1** — **not suitable for regular-sized white text**; suitable for appropriately sized non-text icons when evaluated against relevant contrast rules. Prefer the deeper primary for labeled buttons.
- `#6F6A7D` on white = **5.21:1**; on `#F8F7FB` = **4.88:1**.
- Default subtle card and input borders are intentionally very light. Ensure input identification and focused/invalid states are not conveyed only through low-contrast outlines. Audit these with real UI states.
- Use existing accessible error/success semantic colors where available rather than inventing a separate palette in this phase.

## 3. Type scale

Do not introduce a new font family just to implement v1. Preserve the existing app font stack and language-specific rendering.

| Role                      | Suggested size |                    Weight | Line height |
| ------------------------- | -------------: | ------------------------: | ----------: |
| Page heading              |        28–32px |                   650–700 |   1.25–1.35 |
| Auth heading              |           30px |                   650–700 |         1.3 |
| Brand wordmark            |           20px |                   600–700 |        1.35 |
| Body / dialogue           |           16px |                       400 |     1.6–1.7 |
| Narration                 |           16px |                400 italic |     1.6–1.7 |
| Labels and secondary copy |           14px | 500–600 labels / 400 copy |     1.4–1.5 |
| Timestamp / helper        |           12px |                       400 |         1.4 |

Chinese and Japanese text should have comfortable line breaking; never create artificial whitespace by padding every paragraph.

## 4. Spacing and shape

**Spacing scale:** `4 / 8 / 12 / 16 / 20 / 24 / 32 / 40px`.

| Token               |    Value | Role                              |
| ------------------- | -------: | --------------------------------- |
| `--radius-dialogue` |   `10px` | Character spoken-dialogue bubbles |
| `--radius-control`  |   `12px` | Inputs and solid CTAs             |
| `--radius-card`     |   `20px` | Auth and other main cards         |
| `--radius-composer` |   `20px` | Chat text composer                |
| `--radius-round`    | `9999px` | Circular icon controls            |

Prefer spacing tokens to arbitrary per-page gaps. Avoid using giant paragraph margins inside message bubbles.

## 5. Component specifications

### 5.1 PrimaryButton

- Default: background `brand-primary`, white text, no heavy shadow or gradient.
- Hover: `brand-hover`; active: `brand-active`.
- Focus: clearly visible violet `:focus-visible` indicator; do not remove focus for keyboard navigation.
- Disabled: `brand-disabled` background and legible muted content; preserve disabled semantics.
- **Medium / page CTA**: height `48px`, radius `12–14px`, horizontal padding `20px`.
- **Compact / card CTA**: height `44px`, radius `12px`, horizontal padding `18px`.
- Do not convert every black element or destructive/secondary button to primary purple.

### 5.2 TextField / PasswordField

- Height `48px`, surface white, radius `12px`, padding inline `14–16px`.
- Normal border `#DCD9E5`; hover border can darken slightly.
- Focus border `#9985CF`, with e.g. `0 0 0 3px rgba(153,133,207,.16)` _in addition to_ a clearly visible keyboard focus treatment.
- Avoid stacked browser/framework focus borders and heavy black double outlines; scope changes to the field components.
- Visible label; correct `autocomplete`, errors, password managers, IME, and accessible labels.
- Password reveal control uses an accessible icon button without creating a new form flow.

### 5.3 CharacterMessage

- Preserve one logical message: avatar, content, one timestamp, existing actions.
- **Narration:** no bubble; muted `text-secondary`; italic; standard readable size.
- **Dialogue:** `brand-primary` background, full-opacity white text, `10px` radius, padding `12px 16px`.
- Group consecutive dialogue paragraphs in one bubble; narration between dialogue paragraphs splits the bubbles.
- Ensure Markdown paragraph margins do not add unwanted top padding; first child top margin / last child bottom margin = 0 when appropriate.
- Separate narration/dialogue only from a reliable existing format convention (e.g. complete italic paragraphs if this is established). Do not guess from punctuation or add LLM classification calls.
- Preserve Markdown, streamed text, copy, select, and mobile readability.

### 5.4 UserMessage

- Neutral gray `#EFEFF1` background, text `#242424`, `12px` radius.
- Keep existing alignment and message metadata; do not color user messages violet.

### 5.5 ChatComposer

- White surface, subtle border, `20px` radius, multiline auto-height with existing max-height.
- Unified circular action button, approximately **38px visual size**, with an accessible hit area ideally >= `44px`.
- Empty input: disabled neutral arrow; text ready: send arrow; generating: stop square.
- `#9985CF` may be used behind the white icon; **do not use this pairing for small white text labels**.
- Reuse existing streaming abort/cancel logic; never replace it with a visual-only state.

### 5.6 AuthCard / Login

- Page `#F8F7FB`, centered white card, max width `420px`, radius `20px`, subtle border `#EAE7F0`.
- Padding `36px` desktop / `24px` mobile, adjusted for narrower viewports.
- Existing character-avatar logo + “Mortis AI” wordmark.
- Heading `欢迎回来` and subtitle `继续你的故事。` with existing i18n conventions.
- Email and password controls use shared TextField styles.
- Login CTA uses `brand-primary` and appropriate loading states.
- **Private application**: no signup, forgotten-password prompt, OAuth, placeholder links, or fictional auth flows.

### 5.7 CharacterLibrary

- Preserve existing page, cards, image layout, content, and spacing.
- `创建角色`: page-size PrimaryButton.
- `开始对话`: compact PrimaryButton.
- Card borders remain subtle and neutral; violet communicates actions, not decoration.

## 6. Light theme CSS variable reference (illustrative)

Use the project's existing token mechanism; the following is **not** a command to replace its theme implementation.

```css
:root {
  --color-brand-primary: #7f68bb;
  --color-brand-hover: #725bae;
  --color-brand-active: #684fa5;
  --color-brand-soft: #9985cf;
  --color-brand-disabled: #d8d0ea;
  --color-page: #f8f7fb;
  --color-surface: #ffffff;
  --color-text-primary: #202024;
  --color-text-secondary: #6f6a7d;
  --color-text-on-brand: #ffffff;
  --color-border-subtle: #eae7f0;
  --color-border-input: #dcd9e5;
  --color-bubble-user: #efeff1;
  --color-text-user: #242424;
  --radius-dialogue: 10px;
  --radius-control: 12px;
  --radius-card: 20px;
  --radius-composer: 20px;
  --radius-round: 9999px;
}
```

## 7. Practical implementation rules

1. **Audit first.** Locate existing tokens, shared Button/Input components, Chat, Login, and Character pages before editing.
2. **Choose one source of truth.** Put semantic tokens in the existing theme layer (or a small centralized theme file), not duplicated constants in every component.
3. **Adopt gradually.** Refactor affected shared components and the three agreed pages, but do not mass-replace all black/gray colors throughout the repo.
4. **Keep component variants semantic:** `primary`, `secondary`, `ghost`, `danger` if such variants already exist; never assume every button should be violet.
5. **Keep existing dark mode working.** If the app already supports it, add appropriate dark-mode mappings rather than forcing a light palette into dark theme. If dark-mode design is not agreed, document that limitation and don't invent a new dark palette.
6. **Keep existing i18n and responsive behavior.** No language-specific hardcoding, no mobile overflow.
7. **Test accessibility and functionality.** Focus/hover/disabled, keyboard, forms, IME, login, streaming, cancellation, message rendering.
8. **Document exceptions.** Where current layouts don't fit a token, note it instead of silently overriding styles globally.

## 8. Scope / non-goals

- No backend, database, auth-flow, or LLM changes.
- No new sign-up or password recovery capabilities.
- No complete redesign of approved layouts.
- No new animation, illustration, color gradients, or component library solely for v1.
- No forced application-wide theme migration without first assessing actual code structure.

## 9. Definition of done

- Shared brand colors and common radii are defined in a central location.
- Chat, Login, and Character Library use semantic styles consistently.
- Previously approved functionality and layout remain intact.
- No obvious duplicate hardcoded lavender values in touched components.
- Lint / typecheck / relevant tests pass, or any failures are transparently reported.
- v1 design documentation exists in the repository and notes accessibility tradeoffs.
