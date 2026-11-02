import { useRef, useState, type KeyboardEvent } from "react";

interface NumberFieldProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}

function parse(text: string): number | null {
  if (text.trim() === "") return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

function clamp(value: number, min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * A labelled number box the operator can type in freely. Keystrokes stay local while typing, so
 * clearing the box or passing through an out-of-range value never snaps it back; the value commits
 * once, clamped to the limits, on blur or Enter. Escape or an unreadable entry restores the last
 * value, and an entry that would not stand as typed is flagged until then.
 *
 * @param props.value - The committed value, which the box follows unless it is being typed in.
 * @param props.onChange - Called on a commit that changes the value.
 */
export function NumberField({ label, value, onChange, min, max, step = 0.1, disabled }: NumberFieldProps) {
  // The text being typed; null follows the value, so a map drag still updates the box.
  const [typed, setTyped] = useState<string | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const parsed = typed === null ? value : parse(typed);
  const invalid = parsed === null || parsed !== clamp(parsed, min, max);

  const commit = () => {
    setTyped(null);
    if (typed === null) return;
    const next = parsed === null ? value : clamp(parsed, min, max);
    // React compares number boxes loosely and would leave "040" showing for 40.
    if (input.current) input.current.value = String(next);
    if (next !== value) onChange(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      commit();
    } else if (event.key === "Escape") {
      setTyped(null);
    }
  };

  return (
    <label>
      {label}
      <input
        ref={input}
        type="number"
        value={typed ?? value}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        aria-invalid={invalid}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={commit}
        onKeyDown={onKeyDown}
      />
    </label>
  );
}
