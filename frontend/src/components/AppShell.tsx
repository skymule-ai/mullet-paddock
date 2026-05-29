import { useQuery } from "@tanstack/react-query";
import { Command } from "lucide-react";
import { useEffect, useMemo } from "react";

import { gatewayClient } from "../api/client";
import { connectGatewaySocket } from "../api/websocket";
import { useDroneStore } from "../features/drones/droneStore";
import type { ActionResponse } from "../features/drones/droneTypes";
import { ConnectionBar } from "./ConnectionBar";
import { ControlSplitView } from "./ControlSplitView";
import { DroneList } from "./DroneList";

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
    ingestMessage,
    setLastActionResponse
  } = useDroneStore();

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

  async function runAction(action: () => Promise<ActionResponse>) {
    const response = await action();
    setLastActionResponse(response);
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
        <ConnectionBar gateway={gateway} websocketConnected={websocketConnected} lastUpdateAt={lastUpdateAt} online={gatewayOnline} />
      </header>

      <main className="workspace">
        <DroneList drones={droneList} selectedDroneId={selectedDroneId} onSelect={selectDrone} />

        <ControlSplitView
          events={events}
          selectedDroneId={selectedDroneId}
          status={selectedDrone}
          onConnect={() => selectedDrone && runAction(() => gatewayClient.connect(selectedDrone.id))}
          onDisconnect={() => selectedDrone && runAction(() => gatewayClient.disconnect(selectedDrone.id))}
          onTakeoff={() => selectedDrone && runAction(() => gatewayClient.takeoff(selectedDrone.id, { altitude_m: 2.0 }))}
          onEnableOffboard={() => selectedDrone && runAction(() => gatewayClient.enableOffboard(selectedDrone.id))}
          onDisableOffboard={() => selectedDrone && runAction(() => gatewayClient.disableOffboard(selectedDrone.id))}
          onLand={(emergency) =>
            selectedDrone &&
            runAction(() =>
              gatewayClient.land(selectedDrone.id, {
                reason: emergency ? "operator_emergency" : "operator_request",
                emergency
              })
            )
          }
          onCancel={() => selectedDrone && runAction(() => gatewayClient.cancel(selectedDrone.id))}
        />
      </main>
    </div>
  );
}
