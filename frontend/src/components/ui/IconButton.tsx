import type { ReactNode } from "react";

interface IconButtonProps {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: ReactNode;
}

/**
 * A square button showing only an icon; the label names it for hover and for screen readers.
 *
 * @param props.pressed - Marks a toggle's state; leave it out for a plain button.
 */
export function IconButton({ label, onClick, disabled, pressed, children }: IconButtonProps) {
  return (
    <button type="button" className={`icon-button ${pressed ? "active" : ""}`} aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}
