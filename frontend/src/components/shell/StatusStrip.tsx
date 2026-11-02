import { useEffect, useState } from "react";

import { useDroneStore } from "../../features/drones/droneStore";
import { formatUtcTime } from "../../features/drones/droneUtils";

const TICK_MS = 1000;

function StatusDot({ name, label, on }: { name: string; label: string; on: boolean }) {
  return (
    <span className="status-item" title={`${label} ${on ? "online" : "offline"}`} aria-label={`${label} ${on ? "online" : "offline"}`}>
      {name}
      <span className="status-dot" data-on={on} />
    </span>
  );
}

/**
 * The thin bar along the top: UTC clock, and whether the gateway and its live link are up.
 *
 * @param props.gatewayOnline - The gateway answers its health check.
 */
export function StatusStrip({ gatewayOnline }: { gatewayOnline: boolean }) {
  const websocketConnected = useDroneStore((state) => state.websocketConnected);
  const lastUpdateAt = useDroneStore((state) => state.lastUpdateAt);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), TICK_MS);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <header className="status-strip">
      <time className="status-clock" dateTime={now.toISOString()}>
        {formatUtcTime(now)}
      </time>
      <div className="status-items">
        <span className="status-item" title="Last telemetry received">
          UPD {lastUpdateAt ? formatUtcTime(new Date(lastUpdateAt)) : "--:--:--Z"}
        </span>
        <StatusDot name="GW" label="Gateway" on={gatewayOnline} />
        <StatusDot name="LINK" label="Live link" on={websocketConnected} />
      </div>
    </header>
  );
}
