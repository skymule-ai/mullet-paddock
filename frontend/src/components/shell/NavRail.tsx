import { MessageSquare, Navigation, Route, ScrollText } from "lucide-react";
import type { ReactNode } from "react";

import { ROUTES, type Page } from "../../app/routes";
import { useDroneStore } from "../../features/drones/droneStore";

const NAV: { page: Page; label: string; icon: ReactNode }[] = [
  { page: "fly", label: "Fly", icon: <Navigation size={18} /> },
  { page: "plan", label: "Plan", icon: <Route size={18} /> }
];

function StatusDot({ name, label, on }: { name: string; label: string; on: boolean }) {
  const state = `${label} ${on ? "online" : "offline"}`;
  return (
    <span className="status-item" title={state} aria-label={state}>
      {name}
      <span className="status-dot" data-on={on} />
    </span>
  );
}

interface NavRailProps {
  page: Page;
  logOpen: boolean;
  onToggleLog: () => void;
  /** Left out when no chat server is configured: then there is no button either. */
  chat?: { open: boolean; connected: boolean; onToggle: () => void };
  gatewayOnline: boolean;
}

/**
 * The left rail: logo, the two pages, the event log and chat toggles, and whether the gateway and its live
 * link are up.
 */
export function NavRail({ page, logOpen, onToggleLog, chat, gatewayOnline }: NavRailProps) {
  const websocketConnected = useDroneStore((state) => state.websocketConnected);

  return (
    <nav className="nav-rail" aria-label="Main">
      <img className="nav-logo" src="/skymule-icon.svg" alt="Skymule" width={32} height={32} />
      {NAV.map(({ page: target, label, icon }) => (
        <a key={target} className="nav-item" href={ROUTES[target]} title={label} aria-label={label} aria-current={page === target ? "page" : undefined}>
          {icon}
        </a>
      ))}
      <button
        type="button"
        className="nav-item"
        title="Event log"
        aria-label="Event log"
        aria-pressed={logOpen}
        disabled={page !== "fly"}
        onClick={onToggleLog}
      >
        <ScrollText size={18} />
      </button>
      {chat && (
        <button
          type="button"
          className="nav-item"
          title={chat.connected ? "Chat" : "Chat: the agent is offline"}
          aria-label="Chat"
          aria-pressed={chat.open}
          // An open chat can still be closed once the agent is gone.
          disabled={!chat.connected && !chat.open}
          onClick={chat.onToggle}
        >
          <MessageSquare size={18} />
        </button>
      )}
      <div className="nav-status">
        <StatusDot name="GW" label="Gateway" on={gatewayOnline} />
        <StatusDot name="LINK" label="Live link" on={websocketConnected} />
      </div>
    </nav>
  );
}
