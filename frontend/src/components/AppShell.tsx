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
import { MissionBuilderPage } from "./missions/MissionBuilderPage";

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

  function note(droneId: string, severity: "info" | "warning", message: string) {
    ingestMessage({
      type: "drone_event",
      data: { id: `gateway-${Date.now()}`, drone_id: droneId, timestamp: new Date().toISOString(), severity, source: "gateway", message }
    });
  }

  // A rejected command would otherwise vanish silently; show it on the event timeline. An
  // accepted recording command shows too: its message says where the run was saved.
  async function runAction(droneId: string, action: () => Promise<ActionResponse>, announce = false) {
    try {
      const response = await action();
      if (!response.accepted) note(droneId, "warning", `${response.action} rejected: ${response.message}`);
      else if (announce) note(droneId, "info", response.message);
    } catch (error) {
      note(droneId, "warning", `Gateway unreachable: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function onCommand(command: DroneCommand) {
    if (!selectedDrone) return;
    const takeoff = command === "takeoff" ? { altitude_m: TAKEOFF_ALTITUDE_M } : undefined;
    const recording = command === "start_recording" || command === "stop_recording";
    return runAction(selectedDrone.id, () => gatewayClient.command(selectedDrone.id, command, takeoff), recording);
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
          <ConnectionBar websocketConnected={websocketConnected} lastUpdateAt={lastUpdateAt} online={gatewayOnline} />
        </div>
      </header>

      {onMissionBuilder ? (
        <MissionBuilderPage />
      ) : (
        <main className="workspace">
          <DroneList drones={droneList} selectedDroneId={selectedDroneId} onSelect={selectDrone} />

          <ControlSplitView
            events={events}
            selectedDroneId={selectedDroneId}
            status={selectedDrone}
            onConnect={() => selectedDrone && runAction(selectedDrone.id, () => gatewayClient.connect(selectedDrone.id))}
            onDisconnect={() => selectedDrone && runAction(selectedDrone.id, () => gatewayClient.disconnect(selectedDrone.id))}
            onCommand={onCommand}
          />
        </main>
      )}
    </div>
  );
}
