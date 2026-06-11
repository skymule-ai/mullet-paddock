import { Plane } from "lucide-react";

import type { DroneStatus } from "../features/drones/droneTypes";
import { formatHeartbeatAge } from "../features/drones/droneUtils";

interface DroneListProps {
  drones: DroneStatus[];
  selectedDroneId: string | null;
  onSelect: (id: string) => void;
}

export function DroneList({ drones, selectedDroneId, onSelect }: DroneListProps) {
  return (
    <section className="panel min-h-0">
      <div className="panel-heading">
        <Plane size={18} />
        <h2>Drones</h2>
      </div>
      <div className="mt-4 space-y-2">
        {drones.length === 0 && <div className="empty-panel">No drones discovered</div>}
        {drones.map((drone) => {
          const isConnected = Boolean(drone.connected);

          return (
            <button
              type="button"
              key={drone.id}
              onClick={() => onSelect(drone.id)}
              className={`drone-row ${selectedDroneId === drone.id ? "drone-row-active" : ""}`}
            >
              <div className="drone-row-header">
                <div className="drone-row-identity">
                  <span className="font-semibold text-slate-950">{drone.id}</span>
                  <span className="drone-row-heartbeat">
                    <span>heartbeat</span>
                    <span>{isConnected ? formatHeartbeatAge(drone.last_heartbeat_age_ms) : "n/a"}</span>
                  </span>
                </div>
                <span className={`connection-badge ${isConnected ? "connection-badge-connected" : "connection-badge-disconnected"}`}>
                  {isConnected ? "CONNECTED" : "DISCONNECTED"}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
