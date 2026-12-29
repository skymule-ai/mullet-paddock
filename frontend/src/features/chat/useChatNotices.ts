import { useEffect } from "react";

import type { ChatEvent } from "../../api/duetto";
import { clearNotification, notify } from "../notifications/notificationStore";
import { useChatStore } from "./chatStore";

const APPROVAL_KEY = "chat-approval";

/**
 * Says on the notification pill what the operator would miss with the chat closed: a flight waiting
 * for approval, and how a stop went. A failed stop is said even with the chat open.
 *
 * @param chatOpen - Whether the conversation is on screen.
 * @returns Takes each stop as it happens, for `useChatLink`.
 */
export function useChatNotices(chatOpen: boolean): (event: Extract<ChatEvent, { type: "stopped" }>) => void {
  // Two booleans, so the shell does not re-render with every message. The wait is read from the
  // conversation, so one replayed to a page that reconnects counts too.
  const waiting = useChatStore((state) => state.connected && state.items.some((item) => item.kind === "approval" && item.approved === undefined));

  useEffect(() => {
    if (waiting && !chatOpen) notify({ key: APPROVAL_KEY, level: "warning", message: "The chat waits for your approval" });
    else clearNotification(APPROVAL_KEY);
  }, [waiting, chatOpen]);

  return ({ ok, summary }) => {
    const outcome = summary.split("\n").join("; ");
    if (!ok) notify({ level: "urgent", message: `Stop failed: ${outcome}` });
    else if (!chatOpen) notify({ level: "neutral", message: `Stopped: ${outcome}` });
  };
}
