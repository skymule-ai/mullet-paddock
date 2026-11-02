import { useMemo } from "react";

import { gatewayClient } from "../../api/client";
import { useDroneStore } from "../../features/drones/droneStore";
import { notify } from "../../features/notifications/notificationStore";
import type { ActionResponse, DroneCommand } from "../../features/drones/droneTypes";
import { CommandPanel } from "./CommandPanel";
import { DroneCard } from "./DroneCard";
import { EventLog } from "./EventLog";
import { FleetCard } from "./FleetCard";
import { MissionCard } from "./MissionCard";
import { PositionCard } from "./PositionCard";
import { StateStrip } from "./StateStrip";

const TAKEOFF_ALTITUDE_M = 2.0;

/**
 * The operator's cards over the map: the fleet, the selected drone with its commands, and its
 * position and the event log. State and commands appear only while the drone is connected; the
 * log stays, since a lost drone is when it matters.
 *
 * @param props.logOpen - Whether the event log is showing.
 */
export function FlyPage({ logOpen }: { logOpen: boolean }) {
  const drones = useDroneStore((state) => state.drones);
  const events = useDroneStore((state) => state.events);
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);
  const selectDrone = useDroneStore((state) => state.selectDrone);
  const ingestMessage = useDroneStore((state) => state.ingestMessage);

  const droneList = useMemo(() => Object.values(drones).sort((a, b) => a.id.localeCompare(b.id)), [drones]);
  const selectedDrone = selectedDroneId ? drones[selectedDroneId] ?? null : null;
  const isConnected = Boolean(selectedDrone?.connected);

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
        <DroneCard
          connected={isConnected}
          disabled={!selectedDrone}
          status={selectedDrone}
          onConnect={() => selectedDrone && void runAction(selectedDrone.id, () => gatewayClient.connect(selectedDrone.id))}
          onDisconnect={() => selectedDrone && void runAction(selectedDrone.id, () => gatewayClient.disconnect(selectedDrone.id))}
        />
        {isConnected && (
          <>
            <StateStrip status={selectedDrone} />
            <CommandPanel status={selectedDrone} onCommand={onCommand} />
          </>
        )}
      </div>
      <div className="fly-right">
        <PositionCard status={selectedDrone} />
        {isConnected && selectedDrone && <MissionCard status={selectedDrone} />}
        {logOpen && <EventLog events={events} selectedDroneId={selectedDroneId} />}
      </div>
    </div>
  );
}
