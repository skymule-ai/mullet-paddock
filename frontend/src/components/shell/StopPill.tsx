import { OctagonX } from "lucide-react";

import type { ChatCommand } from "../../api/duetto";

/** Stop for every drone the chat flies, on the map of every page, so it needs no open chat. */
export function StopPill({ send }: { send: (command: ChatCommand) => void }) {
  return (
    <button type="button" className="stop-pill" title="Hold every drone and give up the request" onClick={() => send({ type: "stop" })}>
      <OctagonX size={18} /> Stop all drones
    </button>
  );
}
