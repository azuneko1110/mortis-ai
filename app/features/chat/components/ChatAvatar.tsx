import { Sparkles } from "lucide-react";

export function ChatAvatar() {
  return (
    <span
      aria-hidden="true"
      className="flex size-8 shrink-0 items-center justify-center rounded-control border border-line bg-accent-surface text-focus"
    >
      <Sparkles size={17} strokeWidth={1.5} />
    </span>
  );
}
