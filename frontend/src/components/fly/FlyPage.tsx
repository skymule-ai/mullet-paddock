import { useMemo } from "react";

import { gatewayClient } from "../../api/client";
import { useDroneStore } from "../../features/drones/droneStore";
import { notify } from "../../features/notifications/notificationStore";
import type { ActionResponse, DroneCommand } from "../../features/drones/droneTypes";
import { CameraCard } from "./CameraCard";
import { CommandPanel } from "./CommandPanel";
import { DroneCard } from "./DroneCard";
import { EventLog, type LogSize } from "./EventLog";
import { FleetCard } from "./FleetCard";
import { MissionCard } from "./MissionCard";
import { PositionCard } from "./PositionCard";
import { StateStrip } from "./StateStrip";

const TAKEOFF_ALTITUDE_M = 2.0;

/**
 * The operator's cards over the map: the fleet, the selected drone with its commands, and its
 * position and the event log. State and commands appear only while a drone is selected; the
 * log stays, since a lost drone is when it matters.
 *
 * @param props.logOpen - Whether the event log is showing.
 * @param props.logSize - What the operator made of the log's size; the whole right column is as wide.
 */
export function FlyPage({ logOpen, logSize, onLogResize }: { logOpen: boolean; logSize: LogSize; onLogResize: (size: LogSize) => void }) {
  const drones = useDroneStore((state) => state.drones);
  const events = useDroneStore((state) => state.events);
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);
  const selectDrone = useDroneStore((state) => state.selectDrone);
  const ingestMessage = useDroneStore((state) => state.ingestMessage);

  const droneList = useMemo(() => Object.values(drones).sort((a, b) => a.id.localeCompare(b.id)), [drones]);
  const selectedDrone = selectedDroneId ? drones[selectedDroneId] ?? null : null;
  // Only the simulated drones serve pictures today, so there is no default.
  const cameraUrl: string | undefined = import.meta.env.VITE_CAMERA_URL;

  // The gateway logs every command's outcome. A rejection also goes on the pill, since the log
  // may be hidden; a command that never reached the gateway is logged here, as only we know of it.
  async function runAction(droneId: string, action: () => Promise<ActionResponse>) {
    try {
      const response = await action();
      if (!response.accepted) notify({ level: "warning", message: `${droneId}: ${response.action} rejected: ${response.message}` });
    } catch (error) {
      const message = `Gateway unreachable: ${error instanceof Error ? error.message : String(error)}`;
      notify({ level: "warning", message: `${droneId}: ${message}` });
      ingestMessage({
        type: "drone_event",
        data: { id: `paddock-${Date.now()}`, drone_id: droneId, timestamp: new Date().toISOString(), severity: "warning", source: "paddock", message }
      });
    }
  }

  function onCommand(command: DroneCommand) {
    if (!selectedDrone) return;
    const takeoff = command === "takeoff" ? { altitude_m: TAKEOFF_ALTITUDE_M } : undefined;
    return runAction(selectedDrone.id, () => gatewayClient.command(selectedDrone.id, command, takeoff));
  }

  return (
    <div className="fly">
      <div className="fly-left">
        <FleetCard drones={droneList} selectedDroneId={selectedDroneId} onSelect={selectDrone} />
        <DroneCard status={selectedDrone} />
        {selectedDrone && (
          <>
            <StateStrip status={selectedDrone} />
            {cameraUrl && <CameraCard key={selectedDrone.id} baseUrl={cameraUrl} droneId={selectedDrone.id} />}
            <CommandPanel status={selectedDrone} onCommand={onCommand} />
          </>
        )}
      </div>
      <div className="fly-right">
        <PositionCard status={selectedDrone} />
        {selectedDrone && <MissionCard status={selectedDrone} />}
        {logOpen && <EventLog events={events} selectedDroneId={selectedDroneId} size={logSize} onResize={onLogResize} />}
      </div>
    </div>
  );
}
