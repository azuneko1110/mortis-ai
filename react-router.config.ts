import type { Config } from "@react-router/dev/config";

export default {
  // The framework server renders the frontend; backend APIs live separately.
  ssr: true,
} satisfies Config;
