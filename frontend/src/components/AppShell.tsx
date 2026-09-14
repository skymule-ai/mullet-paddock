import { useQuery } from "@tanstack/react-query";
import { Command, Route } from "lucide-react";
import { useEffect, useMemo, useSyncExternalStore } from "react";

import { gatewayClient } from "../api/client";
import { connectGatewaySocket } from "../api/websocket";
import { useDroneStore } from "../features/drones/droneStore";
import type { ActionResponse, DroneCommand } from "../features/drones/droneTypes";
import { ConnectionBar } from "./ConnectionBar";
import { ControlSplitView } from "./ControlSplitView";
import { DroneList } from "./DroneList";
import { MissionBuilder } from "./MissionBuilder";

const TAKEOFF_ALTITUDE_M = 2.0;
const MISSION_BUILDER_ROUTE = "#/mission-builder";

// Two pages need no router: the URL hash picks the page, and links, back button and deep links
// all work natively.
function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

export function AppShell() {
  const {
    drones,
    events,
    gateway,
    selectedDroneId,
    websocketConnected,
    lastUpdateAt,
    setInitialDrones,
    selectDrone,
    setWebSocketConnected,
    ingestMessage
  } = useDroneStore();

  const onMissionBuilder = useSyncExternalStore(subscribeToHash, () => window.location.hash) === MISSION_BUILDER_ROUTE;
  const healthQuery = useQuery({ queryKey: ["health"], queryFn: gatewayClient.health });
  const dronesQuery = useQuery({ queryKey: ["drones"], queryFn: gatewayClient.listDrones });

  useEffect(() => {
    if (healthQuery.data) ingestMessage({ type: "gateway_status", data: healthQuery.data });
  }, [healthQuery.data, ingestMessage]);

  useEffect(() => {
    if (dronesQuery.data) setInitialDrones(dronesQuery.data);
  }, [dronesQuery.data, setInitialDrones]);

  useEffect(() => {
    return connectGatewaySocket({
      onMessage: ingestMessage,
      onOpen: () => setWebSocketConnected(true),
      onClose: () => setWebSocketConnected(false)
    });
  }, [ingestMessage, setWebSocketConnected]);

  const droneList = useMemo(() => Object.values(drones).sort((a, b) => a.id.localeCompare(b.id)), [drones]);
  const selectedDrone = selectedDroneId ? drones[selectedDroneId] ?? null : null;
  const gatewayOnline = Boolean(healthQuery.data?.ok) && !healthQuery.isError;

  // A rejected command would otherwise vanish silently; show it on the event timeline.
  async function runAction(action: () => Promise<ActionResponse>) {
    const response = await action();
    if (response.accepted) return;
    ingestMessage({
      type: "drone_event",
      data: {
        id: `rejected-${Date.now()}`,
        drone_id: response.drone_id,
        timestamp: new Date().toISOString(),
        severity: "warning",
        source: "gateway",
        message: `${response.action} rejected: ${response.message}`
      }
    });
  }

  function onCommand(command: DroneCommand) {
    if (!selectedDrone) return;
    const takeoff = command === "takeoff" ? { altitude_m: TAKEOFF_ALTITUDE_M } : undefined;
    void runAction(() => gatewayClient.command(selectedDrone.id, command, takeoff));
  }

  return (
    <div className="app-shell min-h-screen bg-slate-100 text-slate-950">
      <header className="topbar">
        <div>
          <div className="flex items-center gap-3">
            <div className="app-icon">
              <Command size={22} />
            </div>
            <div>
              <h1>Mullet Control Center</h1>
              <p>Operator gateway for semantic drone actions</p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {!onMissionBuilder && (
            <a className="action-button topbar-link" href={MISSION_BUILDER_ROUTE}>
              <Route size={16} />
              Mission builder
            </a>
          )}
          <ConnectionBar gateway={gateway} websocketConnected={websocketConnected} lastUpdateAt={lastUpdateAt} online={gatewayOnline} />
        </div>
      </header>

      {onMissionBuilder ? (
        <MissionBuilder />
      ) : (
        <main className="workspace">
          <DroneList drones={droneList} selectedDroneId={selectedDroneId} onSelect={selectDrone} />

          <ControlSplitView
            events={events}
            selectedDroneId={selectedDroneId}
            status={selectedDrone}
            onConnect={() => selectedDrone && runAction(() => gatewayClient.connect(selectedDrone.id))}
            onDisconnect={() => selectedDrone && runAction(() => gatewayClient.disconnect(selectedDrone.id))}
            onCommand={onCommand}
          />
        </main>
      )}
    </div>
  );
}
