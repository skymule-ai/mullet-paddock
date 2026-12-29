import type { GatewayMessage } from "../features/drones/droneTypes";
import { buildWebSocketUrl } from "../features/drones/droneUtils";
import { gatewayUrl } from "./client";

interface SocketOptions<T> {
  onMessage: (message: T) => void;
  /** A message that is not JSON. */
  onInvalid: () => void;
  onOpen: () => void;
  /** Lost, or never opened; `reason` is the server's, often empty. It tries again by itself. */
  onClose: (reason: string) => void;
}

/** A JSON WebSocket that reconnects until the caller closes it. */
export function connectSocket<T>(url: string, options: SocketOptions<T>): { send: (message: object) => void; close: () => void } {
  let socket: WebSocket | null = null;
  let closedByCaller = false;
  let retryMs = 500;
  let retryHandle: number | null = null;

  const open = () => {
    socket = new WebSocket(url);
    socket.onopen = () => {
      retryMs = 500;
      options.onOpen();
    };
    socket.onclose = (event) => {
      // The caller knows. Its socket can finish closing after a new one opened (StrictMode does
      // this), and reporting that would mark a live link as lost.
      if (closedByCaller) return;
      options.onClose(event?.reason ?? "");
      retryHandle = window.setTimeout(open, retryMs);
      retryMs = Math.min(retryMs * 2, 5000);
    };
    socket.onmessage = (event) => {
      let message: T;
      try {
        message = JSON.parse(event.data) as T;
      } catch {
        options.onInvalid();
        return;
      }
      options.onMessage(message);
    };
  };

  open();
  return {
    send: (message) => socket?.send(JSON.stringify(message)),
    close: () => {
      closedByCaller = true;
      if (retryHandle !== null) window.clearTimeout(retryHandle);
      socket?.close();
    }
  };
}

interface GatewaySocketOptions {
  onMessage: (message: GatewayMessage) => void;
  onOpen: () => void;
  onClose: () => void;
}

export function connectGatewaySocket(options: GatewaySocketOptions): () => void {
  return connectSocket<GatewayMessage>(buildWebSocketUrl(gatewayUrl), {
    ...options,
    onInvalid: () => options.onMessage({ type: "error", data: { message: "Invalid WebSocket payload" } })
  }).close;
}
