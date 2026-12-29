import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

// How close to the bottom, in pixels, still counts as following the newest line.
const FOLLOW_SLACK_PX = 8;

/**
 * Keeps a scrolling list at its newest entry until the operator scrolls up to read, and again once
 * back at the bottom.
 *
 * @param newest - Anything that changes when the end of the list does.
 * @returns What the scrolling element needs.
 */
export function useFollowNewest<T extends HTMLElement>(newest: unknown): { ref: RefObject<T>; onScroll: () => void } {
  const ref = useRef<T>(null);
  const following = useRef(true);

  useLayoutEffect(() => {
    const list = ref.current;
    if (list && following.current) list.scrollTop = list.scrollHeight;
  }, [newest]);

  // A list that gets narrower or shorter keeps its scroll position, which is no longer the bottom.
  useEffect(() => {
    const list = ref.current;
    if (!list || !("ResizeObserver" in window)) return; // jsdom has none
    const observer = new ResizeObserver(() => {
      if (following.current) list.scrollTop = list.scrollHeight;
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [newest]);

  function onScroll() {
    const list = ref.current;
    if (list) following.current = list.scrollHeight - list.scrollTop - list.clientHeight <= FOLLOW_SLACK_PX;
  }

  return { ref, onScroll };
}
