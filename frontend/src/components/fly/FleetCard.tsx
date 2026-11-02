import type { DroneStatus } from "../../features/drones/droneTypes";
import { formatHeartbeatAge } from "../../features/drones/droneUtils";
import { Card } from "../ui/Card";

interface FleetCardProps {
  drones: DroneStatus[];
  selectedDroneId: string | null;
  onSelect: (id: string) => void;
}

export function FleetCard({ drones, selectedDroneId, onSelect }: FleetCardProps) {
  return (
    <Card title="Fleet" className="fleet-card">
      {drones.length === 0 && <p className="card-empty">No drones discovered</p>}
      {drones.map((drone) => {
        const isConnected = Boolean(drone.connected);

        return (
          <button type="button" key={drone.id} onClick={() => onSelect(drone.id)} className="fleet-row" aria-pressed={selectedDroneId === drone.id}>
            <span className="fleet-row-top">
              <strong>{drone.id}</strong>
              <span className="fleet-link" data-on={isConnected}>
                {isConnected ? "CONNECTED" : "DISCONNECTED"}
              </span>
            </span>
            <span className="fleet-row-meta">
              <span>heartbeat</span>
              <span>{isConnected ? formatHeartbeatAge(drone.last_heartbeat_age_ms) : "n/a"}</span>
            </span>
          </button>
        );
      })}
    </Card>
  );
}
