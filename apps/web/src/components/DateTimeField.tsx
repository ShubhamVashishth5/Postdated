import { useRef } from "react";
import { formatWhen, fromLocalInput } from "../lib/format";

interface Props {
  value: string;
  onChange: (value: string) => void;
  label: string;
}

/**
 * Shows the date as "Sat 5 Dec, 3:30 pm" and opens the platform's own
 * date and time picker when tapped.
 */
export function DateTimeField({ value, onChange, label }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const ms = fromLocalInput(value);

  return (
    <span className="date-field">
      <button
        type="button"
        className="date-text"
        aria-label={`${label}: ${Number.isNaN(ms) ? "not set" : formatWhen(ms)}`}
        onClick={() => {
          const el = input.current;
          if (!el) return;
          try {
            el.showPicker();
          } catch {
            el.focus();
          }
        }}
      >
        {Number.isNaN(ms) ? "Pick a time" : formatWhen(ms)}
      </button>
      <input
        ref={input}
        type="datetime-local"
        tabIndex={-1}
        aria-hidden="true"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </span>
  );
}
