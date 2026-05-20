import { Activity, Radio, Wifi, WifiOff } from "lucide-react";

import type { GatewayHealth } from "../features/drones/droneTypes";

interface ConnectionBarProps {
  gateway: GatewayHealth | null;
  websocketConnected: boolean;
  lastUpdateAt: string | null;
  online: boolean;
}

export function ConnectionBar({ gateway, websocketConnected, lastUpdateAt, online }: ConnectionBarProps) {
  const mode = gateway?.mode ?? "mock";
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
      <StatusPill active={online} label={online ? "Gateway online" : "Gateway offline"} />
      <span className={`mode-pill ${mode === "mock" ? "mode-pill-mock" : "mode-pill-ros"}`}>
        <Radio size={14} />
        {mode === "mock" ? "MOCK MODE" : "ROS2 MODE"}
      </span>
      <span className={`status-pill ${websocketConnected ? "status-pill-green" : "status-pill-red"}`}>
        {websocketConnected ? <Wifi size={14} /> : <WifiOff size={14} />}
        {websocketConnected ? "WebSocket connected" : "WebSocket disconnected"}
      </span>
      <span className="status-pill status-pill-neutral">
        <Activity size={14} />
        Last update {lastUpdateAt ? new Date(lastUpdateAt).toLocaleTimeString() : "n/a"}
      </span>
    </div>
  );
}

function StatusPill({ active, label }: { active: boolean; label: string }) {
  return <span className={`status-pill ${active ? "status-pill-green" : "status-pill-red"}`}>{label}</span>;
}

