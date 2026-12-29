import { ResizeHandle, token } from "../ui/ResizeHandle";

/** The chat's width and the bounds chat.css gives it. The chat comes right after the handle. */
function measure(handle: HTMLElement) {
  const min = token("--chat-width");
  const max = Math.max(min, window.innerWidth - token("--rail-width") - token("--stage-min-width"));
  return { size: handle.nextElementSibling!.getBoundingClientRect().width, min, max };
}

/** The divider between the map and the chat. It must be rendered just before the chat. */
export function ChatResizer({ onResize }: { onResize: (width: number) => void }) {
  return <ResizeHandle label="Resize chat" grows="left" measure={measure} onResize={onResize} />;
}
