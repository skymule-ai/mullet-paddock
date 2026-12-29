import { useCallback, useEffect, useRef } from "react";

import type { AgentMessage, ChatCommand, ChatEvent } from "../../api/duetto";
import { connectSocket } from "../../api/websocket";
import { useChatStore } from "./chatStore";

/**
 * Keeps the chat store fed for as long as the app runs.
 *
 * @param url - The chat server, or undefined to have no chat.
 * @param onStopped - Told of a stop as it happens, never of one replayed by `history`.
 * @returns Sends a command to the server. The caller checks that it is connected.
 */
export function useChatLink(url: string | undefined, onStopped?: (event: Extract<ChatEvent, { type: "stopped" }>) => void): (command: ChatCommand) => void {
  const link = useRef<ReturnType<typeof connectSocket> | null>(null);
  // Through a ref, so a new callback does not reconnect the socket.
  const stopped = useRef(onStopped);
  stopped.current = onStopped;

  useEffect(() => {
    if (!url) return;
    const { ingest, setConnected } = useChatStore.getState();
    link.current = connectSocket<AgentMessage>(url, {
      onMessage: (message) => {
        ingest(message);
        if (message.type === "stopped") stopped.current?.(message);
      },
      onInvalid: () => ingest({ type: "error", message: "Invalid message from the chat server" }),
      onOpen: () => setConnected(true),
      onClose: (reason) => setConnected(false, reason)
    });
    return () => {
      link.current?.close();
      link.current = null;
      setConnected(false);
    };
  }, [url]);

  return useCallback((command) => link.current?.send(command), []);
}
