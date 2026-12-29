import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";

const KEY_STEP_PX = 20;

/** A length in px from tokens.css, for bounds that CSS applies too. */
export function token(name: string): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
}

interface ResizeHandleProps {
  label: string;
  /** The way to drag to make it bigger: a left edge, or a bottom one. */
  grows: "left" | "down";
  /** The size on screen now and its bounds, the same that CSS applies. */
  measure: (handle: HTMLElement) => { size: number; min: number; max: number };
  onResize: (size: number) => void;
}

/**
 * An edge to drag, or to move with the arrow keys, with a small grip that shows where. Every move
 * starts from the size on screen and stays within its bounds, so turning back responds at once.
 */
export function ResizeHandle({ label, grows, measure, onResize }: ResizeHandleProps) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ at: number; size: number } | null>(null);
  const position = (event: PointerEvent) => (grows === "left" ? -event.clientX : event.clientY);

  function resizeTo(handle: HTMLElement, wanted: number) {
    const { min, max } = measure(handle);
    onResize(Math.max(min, Math.min(wanted, max)));
  }

  // The size on screen is known only after layout, and changes with the window as well.
  const describe = () => {
    const { size, min, max } = measure(ref.current!);
    Object.entries({ now: size, min, max }).forEach(([name, value]) => ref.current!.setAttribute(`aria-value${name}`, String(Math.round(value))));
  };
  const latest = useRef(describe);
  latest.current = describe;
  useLayoutEffect(describe);
  useEffect(() => {
    const update = () => latest.current();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    // Otherwise the drag selects text across the page.
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { at: position(event), size: measure(event.currentTarget).size };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (drag.current) resizeTo(event.currentTarget, drag.current.size + position(event) - drag.current.at);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const [more, less] = grows === "left" ? ["ArrowLeft", "ArrowRight"] : ["ArrowDown", "ArrowUp"];
    if (event.key !== more && event.key !== less) return;
    event.preventDefault();
    resizeTo(event.currentTarget, measure(event.currentTarget).size + (event.key === more ? KEY_STEP_PX : -KEY_STEP_PX));
  }

  return (
    <div
      ref={ref}
      className="resize-handle"
      data-grows={grows}
      role="separator"
      aria-orientation={grows === "left" ? "vertical" : "horizontal"}
      aria-label={label}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onLostPointerCapture={() => (drag.current = null)}
      onKeyDown={onKeyDown}
    />
  );
}
