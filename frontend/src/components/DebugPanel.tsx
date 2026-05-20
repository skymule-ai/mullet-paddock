import { Bug } from "lucide-react";

import type { ActionResponse, DroneStatus, GatewayMessage } from "../features/drones/droneTypes";

interface DebugPanelProps {
  status: DroneStatus | null;
  lastActionResponse: ActionResponse | null;
  recentMessages: GatewayMessage[];
}

export function DebugPanel({ status, lastActionResponse, recentMessages }: DebugPanelProps) {
  return (
    <section className="panel min-h-0">
      <div className="panel-heading">
        <Bug size={18} />
        <h2>Debug</h2>
      </div>
      <div className="debug-stack mt-4">
        <DebugBlock title="Raw status" value={status} />
        <DebugBlock title="Last command" value={lastActionResponse} />
        <DebugBlock title="Recent WebSocket messages" value={recentMessages.slice(0, 5)} />
      </div>
    </section>
  );
}

function DebugBlock({ title, value }: { title: string; value: unknown }) {
  return (
    <div>
      <h3>{title}</h3>
      <pre>{JSON.stringify(value ?? null, null, 2)}</pre>
    </div>
  );
}

