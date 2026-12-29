import { droneColor } from "../../features/drones/droneColor";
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
      {drones.map((drone) => (
        <button type="button" key={drone.id} onClick={() => onSelect(drone.id)} className="fleet-row" aria-pressed={selectedDroneId === drone.id}>
          <strong style={{ color: droneColor(drone.id) }}>{drone.id}</strong>
          <span className="fleet-row-meta">
            <span>heartbeat</span>
            <span>{formatHeartbeatAge(drone.last_heartbeat_age_ms)}</span>
          </span>
        </button>
      ))}
    </Card>
  );
}
