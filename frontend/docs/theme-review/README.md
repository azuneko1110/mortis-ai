# Monochrome theme review

The captures use local fake data, Chromium at 1280 × 720 for desktop and 390 × 844
for mobile, and installed system fonts. They make no provider calls. Before images
were captured before styling changes; the previous light-only UI looked the same
under system-dark preference. Timestamps vary with fixture creation.

## Before and after

| View               | Previous interface                            | Monochrome interface                  |
| ------------------ | --------------------------------------------- | ------------------------------------- |
| Light chat         | [Before](before-light-chat.png)               | [After](after-light-chat.png)         |
| System-dark chat   | [Before (light-only)](before-dark-chat.png)   | [After (dark)](after-dark-chat.png)   |
| Light editor       | [Before](before-light-editor.png)             | [After](after-light-editor.png)       |
| System-dark editor | [Before (light-only)](before-dark-editor.png) | [After (dark)](after-dark-editor.png) |

## Additional final views

| View                | Light                              | Dark                             |
| ------------------- | ---------------------------------- | -------------------------------- |
| Search dialog       | [Light](after-light-search.png)    | [Dark](after-dark-search.png)    |
| Portrait management | [Light](after-light-portraits.png) | [Dark](after-dark-portraits.png) |
| Lorebook editor     | [Light](after-light-lore.png)      | [Dark](after-dark-lore.png)      |
| Chinese mobile lore | [Light](after-light-mobile.png)    | [Dark](after-dark-mobile.png)    |

## Review findings

- Lavender surfaces/accents are replaced throughout the application, including the
  favicon. Dark dialog scrims remain black rather than becoming light overlays.
- Assistant messages read directly on the canvas; user messages retain a subtle
  neutral bubble. The composer, preset avatars and selected conversation stay clear.
- Character/portrait/lore fields share readable input borders and restrained radii.
  Decorative card/composer shadows and icon backplates have been removed.
- Search/menu/dialog surfaces and primary/secondary actions follow the same palette.
  Selected conversations retain a surface change plus stronger text weight.
- Chinese/Japanese/English fixture text wraps, mobile forms fit, and the existing
  drawer/navigation is retained. Tablet width was also checked at 768px.
- Browser tests resolve actual RGB colors after CSS minification and verify all
  palette values are neutral. Measured muted-text minimums are 4.93:1 (light) and
  5.44:1 (dark); control borders are 3.69:1 / 4.13:1, primary-button labels 17.93:1 /
  16.44:1, and canvas focus indicators 17.93:1 / 17.18:1.

No remaining application-theme color inconsistency or overflow was found in these
reviewed views. User-uploaded portraits intentionally keep their colors. Native
file picker wording/menus and font rasterization follow the browser/OS; this review
is not a cross-platform pixel baseline or full WCAG certification.

See [the design-system guide](../../THEME.md) for tokens and component conventions,
and [the verification report](../../THEME_VERIFICATION.md) for final checks/files.
