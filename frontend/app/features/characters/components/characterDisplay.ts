import type { CSSProperties } from "react";

/** Display names shrink with their length, so long ones stay within a few lines. */
export function displaySize(name: string): CSSProperties {
  // CJK glyphs are about twice as wide as Latin ones.
  const width = [...name].reduce(
    (sum, glyph) => sum + (glyph.codePointAt(0)! > 0x2e7f ? 2 : 1),
    0,
  );
  const size =
    width <= 4
      ? "6.5rem"
      : width <= 8
        ? "4.5rem"
        : width <= 18
          ? "3.25rem"
          : "2.25rem";
  return { "--display-size": size } as CSSProperties;
}
