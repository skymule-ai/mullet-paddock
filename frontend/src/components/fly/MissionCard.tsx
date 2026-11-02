import { ROUTES } from "../../app/routes";
import type { DroneStatus } from "../../features/drones/droneTypes";
import { hasStartableMission } from "../../features/drones/droneUtils";
import { MissionStatusCard } from "../missions/MissionStatusCard";
import { Card } from "../ui/Card";

/**
 * What mission the drone holds, and the way to Plan when it holds none it could fly.
 *
 * @param props.status - The selected drone.
 */
export function MissionCard({ status }: { status: DroneStatus }) {
  const missions = status.missions ?? [];
  const current = missions.find((mission) => mission.mission_id) ?? missions[0];
  const needsPlan = !hasStartableMission(status) && status.state !== "MISSION";

  return (
    <Card title="Mission">
      {current ? <MissionStatusCard mission={current} /> : <p className="card-empty">No mission framework running on this drone</p>}
      {needsPlan && (
        <a className="btn" href={ROUTES.plan}>
          Plan a mission →
        </a>
      )}
    </Card>
  );
}
