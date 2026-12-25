import { ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";

/** Native selection/keyboard semantics with one shared, inset decorative chevron. */
export function Select({
  className = "",
  children,
  ...props
}: ComponentProps<"select">) {
  return (
    <span
      className={`select-control relative inline-flex min-w-0 max-w-full align-middle ${className}`}
    >
      <select
        {...props}
        className="block h-10 max-md:h-11 w-full min-w-0 appearance-none truncate rounded-control border border-input-line bg-surface-raised py-2 pl-3 pr-11 text-sm text-ink disabled:cursor-not-allowed disabled:opacity-60"
      >
        {children}
      </select>
      <ChevronDown
        size={16}
        aria-hidden="true"
        className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-muted"
      />
    </span>
  );
}
