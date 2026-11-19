import type { InputHTMLAttributes, ReactNode } from "react";

/** A native controlled checkbox with switch semantics and a 44px label hit target. */
export function Switch({
  label,
  checked,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "role" | "children"> & {
  label: ReactNode;
  checked: boolean;
}) {
  return (
    <label className="relative inline-flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium has-disabled:cursor-not-allowed">
      <input
        {...props}
        type="checkbox"
        role="switch"
        checked={checked}
        className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
      />
      <span
        aria-hidden="true"
        className="flex h-6 w-11 shrink-0 items-center rounded-round bg-active peer-checked:bg-brand-primary peer-focus-visible:ring-2 peer-focus-visible:ring-brand-soft peer-focus-visible:ring-offset-2 peer-disabled:opacity-50"
      >
        <span
          className={`size-5 rounded-round bg-white ${checked ? "translate-x-5" : "translate-x-0.5"}`}
        />
      </span>
      <span>{label}</span>
    </label>
  );
}
