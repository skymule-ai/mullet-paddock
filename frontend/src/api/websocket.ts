import type { GatewayMessage } from "../features/drones/droneTypes";
import { buildWebSocketUrl } from "../features/drones/droneUtils";
import { gatewayUrl } from "./client";

interface GatewaySocketOptions {
  onMessage: (message: GatewayMessage) => void;
  onOpen: () => void;
  onClose: () => void;
}

export function connectGatewaySocket(options: GatewaySocketOptions): () => void {
  let socket: WebSocket | null = null;
  let closedByCaller = false;
  let retryMs = 500;
  let retryHandle: number | null = null;

  const open = () => {
    socket = new WebSocket(buildWebSocketUrl(gatewayUrl));
    socket.onopen = () => {
      retryMs = 500;
      options.onOpen();
    };
    socket.onclose = () => {
      // The caller knows. Its socket can finish closing after a new one opened (StrictMode does
      // this), and reporting that would mark a live link as lost.
      if (closedByCaller) return;
      options.onClose();
      retryHandle = window.setTimeout(open, retryMs);
      retryMs = Math.min(retryMs * 2, 5000);
    };
    socket.onmessage = (event) => {
      try {
        options.onMessage(JSON.parse(event.data) as GatewayMessage);
      } catch {
        options.onMessage({ type: "error", data: { message: "Invalid WebSocket payload" } });
      }
    };
  };

  open();
  return () => {
    closedByCaller = true;
    if (retryHandle !== null) window.clearTimeout(retryHandle);
    socket?.close();
  };
}

