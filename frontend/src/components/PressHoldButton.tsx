import type { ButtonHTMLAttributes, CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

interface PressHoldButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick"> {
  armedAriaLabel?: string;
  armedChildren?: ReactNode;
  armedTitle?: string;
  holdMs?: number;
  onComplete: () => void;
  requireArm?: boolean;
}

type HoldSource = "keyboard" | "pointer";

export function PressHoldButton({
  armedAriaLabel,
  armedChildren,
  armedTitle,
  holdMs = 2000,
  onComplete,
  requireArm = false,
  className = "",
  disabled,
  children,
  ...props
}: PressHoldButtonProps) {
  const [armed, setArmed] = useState(false);
  const [holding, setHolding] = useState(false);
  const holdSourceRef = useRef<HoldSource | null>(null);
  const timerRef = useRef<number | null>(null);
  const firedRef = useRef(false);
  const displayArmedContent = !requireArm || armed;
  const content = displayArmedContent ? armedChildren ?? children : children;
  const ariaLabel = displayArmedContent && armedAriaLabel ? armedAriaLabel : props["aria-label"];
  const title = displayArmedContent && armedTitle ? armedTitle : props.title;

  function clearHold(disarm = false) {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    holdSourceRef.current = null;
    setHolding(false);
    if (disarm) setArmed(false);
    firedRef.current = false;
  }

  function arm() {
    if (disabled || armed) return;
    setArmed(true);
  }

  function startHold(source: HoldSource) {
    if (disabled || timerRef.current !== null) return;
    if (requireArm && !armed) {
      arm();
      return;
    }
    firedRef.current = false;
    holdSourceRef.current = source;
    setHolding(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      holdSourceRef.current = null;
      setHolding(false);
      setArmed(false);
      if (!firedRef.current) {
        firedRef.current = true;
        onComplete();
      }
    }, holdMs);
  }

  function handlePointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (disabled) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    startHold("pointer");
  }

  function handlePointerUp() {
    if (holdSourceRef.current === "pointer") clearHold();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      if (event.repeat) return;
      startHold("keyboard");
    }
    if (event.key === "Escape") {
      clearHold(true);
    }
  }

  function handleKeyUp(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === " " || event.key === "Enter") {
      if (holdSourceRef.current === "keyboard") clearHold();
    }
  }

  function handlePointerCancel() {
    if (holdSourceRef.current === "pointer") clearHold();
  }

  useEffect(() => () => clearHold(true), []);

  useEffect(() => {
    if (disabled) clearHold(true);
  }, [disabled]);

  return (
    <button
      {...props}
      aria-label={ariaLabel}
      className={`${className} press-hold-button ${holding ? "press-hold-active" : ""}`}
      disabled={disabled}
      onBlur={() => clearHold(true)}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onPointerCancel={handlePointerCancel}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      style={{ "--hold-ms": `${holdMs}ms`, ...props.style } as CSSProperties}
      title={title}
      type={props.type ?? "button"}
    >
      <span className="press-hold-fill" />
      <span className="press-hold-content">{content}</span>
      <span className="sr-only" aria-live="polite">
        {holding ? `Keep holding for ${holdMs / 1000} seconds to confirm.` : "Press and hold to confirm."}
      </span>
    </button>
  );
}
