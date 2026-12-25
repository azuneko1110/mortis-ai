import type { AvatarPreset } from "../types/character";

const petals = [0, 72, 144, 216, 288];
const covers = {
  moon: {
    ground: "#2c3060",
    art: (
      <>
        <circle cx="150" cy="130" r="82" fill="#cbd0f4" />
        <circle cx="186" cy="106" r="74" fill="#2c3060" />
        <circle cx="58" cy="62" r="5" fill="#cbd0f4" />
        <circle cx="236" cy="206" r="7" fill="#cbd0f4" />
        <circle cx="86" cy="226" r="3.5" fill="#cbd0f4" />
      </>
    ),
  },
  flower: {
    ground: "#a9506f",
    art: (
      <>
        {petals.map((angle) => (
          <ellipse
            key={angle}
            cx="150"
            cy="78"
            rx="33"
            ry="56"
            transform={`rotate(${angle} 150 134)`}
            fill="#f6d3dc"
          />
        ))}
        <circle cx="150" cy="134" r="21" fill="#a9506f" />
      </>
    ),
  },
  leaf: {
    ground: "#2f5f48",
    art: (
      <>
        <path d="M148 238C60 196 62 96 148 30Z" fill="#bfddbb" />
        <path d="M156 238C244 196 242 96 156 30Z" fill="#8fbf95" />
      </>
    ),
  },
  sparkles: {
    ground: "#8a5a1c",
    art: (
      <g fill="#f8dfae">
        <path d="M138 44Q146 126 228 134Q146 142 138 224Q130 142 48 134Q130 126 138 44Z" />
        <path d="M226 40Q229 65 254 68Q229 71 226 96Q223 71 198 68Q223 65 226 40Z" />
        <path d="M222 186Q224 204 242 206Q224 208 222 226Q220 208 202 206Q220 204 222 186Z" />
      </g>
    ),
  },
} satisfies Record<AvatarPreset, unknown>;

/** The full-bleed picture of a character without a portrait. Fills its container. */
export function PresetCover({ avatar }: { avatar: AvatarPreset | null }) {
  const { ground, art } = covers[avatar ?? "sparkles"];
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 300 268"
      preserveAspectRatio="xMidYMid slice"
      className="block size-full"
      style={{ background: ground }}
    >
      {art}
    </svg>
  );
}
