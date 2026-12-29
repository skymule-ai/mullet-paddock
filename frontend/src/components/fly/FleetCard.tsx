import { droneColor } from "../../features/drones/droneColor";
import type { DroneStatus } from "../../features/drones/droneTypes";
import { formatDegrees, formatHeartbeatAge, headingDegrees, positionProblem } from "../../features/drones/droneUtils";
import { Card } from "../ui/Card";

interface FleetCardProps {
  drones: DroneStatus[];
  selectedDroneId: string | null;
  onSelect: (id: string) => void;
}

const metres = (value: number | null) => value?.toFixed(1) ?? "n/a";

/**
 * Every drone with where it is: local position and heading on the left, how old the data is and the
 * global position on the right. The local position is green, amber when something is to be looked at
 * and red when it is not valid; then a line says why, so it does not rest on colour.
 */
export function FleetCard({ drones, selectedDroneId, onSelect }: FleetCardProps) {
  return (
    <Card title="Fleet" className="fleet-card">
      {drones.length === 0 && <p className="card-empty">No drones discovered</p>}
      {drones.map((drone) => {
        const problem = positionProblem(drone);
        const heading = headingDegrees(drone.yaw);
        return (
          <button type="button" key={drone.id} onClick={() => onSelect(drone.id)} className="fleet-row" aria-pressed={selectedDroneId === drone.id}>
            <strong style={{ color: droneColor(drone.id) }}>{drone.id}</strong>
            <span title="Age of the last heartbeat">{formatHeartbeatAge(drone.last_heartbeat_age_ms)}</span>
            <span className="fleet-position" data-tone={problem?.tone ?? "ok"} title={problem?.text ?? "Position valid"}>
              {`x ${metres(drone.x)}  y ${metres(drone.y)}\nz ${metres(drone.z)}  yaw ${heading === null ? "n/a" : `${heading}°`}`}
            </span>
            <span className="fleet-lat-lon">
              {drone.global_position_valid ? `${formatDegrees(drone.lat, "N", "S")}\n${formatDegrees(drone.lon, "E", "W")}` : "lat n/a\nlon n/a"}
            </span>
            {problem && (
              <span className="fleet-problem" data-tone={problem.tone}>
                {problem.text}
              </span>
            )}
          </button>
        );
      })}
    </Card>
  );
}
