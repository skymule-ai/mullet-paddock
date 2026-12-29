import { useRef, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from "react";

const KEY_STEP_PX = 20;

function subscribeToResize(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

/** A length from tokens.css, which the grid's clamp (chat.css) is written with too. */
function token(name: string): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
}

interface ChatResizerProps {
  /** The width last asked for; undefined is the narrowest. */
  width: number | undefined;
  onResize: (width: number) => void;
}

/**
 * The handle on the chat's left edge, dragged or moved with the arrow keys. It must be rendered just
 * before the chat: every move starts from the width that is on screen, and stays within the bounds
 * CSS applies, so turning back responds at once.
 */
export function ChatResizer({ width, onResize }: ChatResizerProps) {
  const windowWidth = useSyncExternalStore(subscribeToResize, () => window.innerWidth);
  const drag = useRef<{ x: number; width: number } | null>(null);
  const min = token("--chat-width");
  const max = Math.max(min, windowWidth - token("--rail-width") - token("--stage-min-width"));
  const clamp = (value: number) => Math.min(Math.max(value, min), max);
  const shownWidth = (handle: Element) => handle.nextElementSibling!.getBoundingClientRect().width;

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    // Otherwise the drag selects text across the page.
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, width: shownWidth(event.currentTarget) };
  }

  function onPointerMove(event: PointerEvent) {
    if (drag.current) onResize(clamp(drag.current.width + drag.current.x - event.clientX));
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    onResize(clamp(shownWidth(event.currentTarget) + (event.key === "ArrowLeft" ? KEY_STEP_PX : -KEY_STEP_PX)));
  }

  return (
    <div
      className="chat-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize chat"
      aria-valuenow={clamp(width ?? min)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onLostPointerCapture={() => (drag.current = null)}
      onKeyDown={onKeyDown}
    />
  );
}
