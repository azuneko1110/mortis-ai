import { useId } from "react";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  lang?: string;
}

/** One choice of a few, as native radio buttons. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className = "",
  ...aria
}: {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  "aria-labelledby": string;
  "aria-describedby"?: string;
}) {
  const name = useId();
  return (
    <div role="radiogroup" {...aria} className={`segmented ${className}`}>
      {options.map((option) => (
        <label
          key={option.value}
          lang={option.lang}
          className="segmented-item max-sm:flex-1 max-sm:px-2"
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
            className="choice-input"
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}
