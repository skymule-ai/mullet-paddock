import { useDroneStore } from "../drones/droneStore";
import { clearNotification, notify } from "./notificationStore";

const heartbeatKey = (droneId: string) => `heartbeat:${droneId}`;

/**
 * Raises what the operator must hear about the fleet. Only on a change, so telemetry neither
 * re-raises a message the operator dismissed nor renders anything while the fleet is quiet.
 *
 * @returns Stops watching.
 */
export function watchFleet(): () => void {
  return useDroneStore.subscribe(({ drones }, { drones: previous }) => {
    if (drones === previous) return;
    // The gateway removes a drone once its heartbeat goes stale, so gone is how a lost one looks.
    // It also logs the loss, so the pill raises it without logging it again.
    for (const [id, drone] of Object.entries(previous)) {
      if (drone.connected && !drones[id]) notify({ key: heartbeatKey(id), level: "urgent", message: `Heartbeat lost: ${id}`, unlogged: true });
    }
    for (const drone of Object.values(drones)) {
      const before = previous[drone.id];
      if (!before) clearNotification(heartbeatKey(drone.id));
      for (const mission of drone.missions ?? []) {
        const was = before?.missions?.find((other) => other.framework === mission.framework);
        if (mission.state === "READY" && was && was.state !== "READY") notify({ level: "positive", message: `${drone.id}: mission ${mission.mission_id} READY` });
      }
    }
  });
}
