import { Plane } from "lucide-react";

import type { DroneStatus } from "../features/drones/droneTypes";
import { formatHeartbeatAge, getStateTone } from "../features/drones/droneUtils";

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
        {drones.map((drone) => (
          <button
            type="button"
            key={drone.id}
            onClick={() => onSelect(drone.id)}
            className={`drone-row ${selectedDroneId === drone.id ? "drone-row-active" : ""}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-950">{drone.id}</span>
              <span className={`state-dot state-${getStateTone(drone.state)}`} />
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              <span className="mini-badge">{drone.state}</span>
              <span className={drone.connected ? "mini-badge green" : "mini-badge red"}>
                {drone.connected ? "connected" : "disconnected"}
              </span>
              {drone.armed && <span className="mini-badge amber">armed</span>}
              {drone.offboard && <span className="mini-badge blue">offboard</span>}
            </div>
            <div className="mt-2 text-left text-xs text-slate-500">heartbeat {formatHeartbeatAge(drone.last_heartbeat_age_ms)}</div>
          </button>
        ))}
      </div>
    </section>
  );
}

