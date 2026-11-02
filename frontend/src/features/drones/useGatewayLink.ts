import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { gatewayClient } from "../../api/client";
import { connectGatewaySocket } from "../../api/websocket";
import { clearNotification, notify } from "../notifications/notificationStore";
import { watchFleet } from "../notifications/watchFleet";
import { useDroneStore } from "./droneStore";

/**
 * Keeps the drone store fed for as long as the app runs: health and fleet polling, and the live
 * WebSocket. Tells the operator when either goes down, and what the fleet does meanwhile.
 *
 * @returns Whether the gateway answers its health check.
 */
export function useGatewayLink(): boolean {
  const setInitialDrones = useDroneStore((state) => state.setInitialDrones);
  const setWebSocketConnected = useDroneStore((state) => state.setWebSocketConnected);
  const ingestMessage = useDroneStore((state) => state.ingestMessage);
  const healthQuery = useQuery({ queryKey: ["health"], queryFn: gatewayClient.health });
  const dronesQuery = useQuery({ queryKey: ["drones"], queryFn: gatewayClient.listDrones });

  // Only an answer or a failure counts, so nothing flashes while the first check is on its way.
  const gatewayDown = healthQuery.isError || healthQuery.data?.ok === false;
  useEffect(() => {
    if (gatewayDown) notify({ key: "gateway", level: "urgent", message: "Gateway offline" });
    else clearNotification("gateway");
  }, [gatewayDown]);

  useEffect(() => watchFleet(), []);

  useEffect(() => {
    if (healthQuery.data) ingestMessage({ type: "gateway_status", data: healthQuery.data });
  }, [healthQuery.data, ingestMessage]);

  useEffect(() => {
    if (dronesQuery.data) setInitialDrones(dronesQuery.data);
  }, [dronesQuery.data, setInitialDrones]);

  useEffect(() => {
    // Every failed reconnect closes again: raise once per outage, or a dismissal would not last.
    let linkDown = false;
    const disconnect = connectGatewaySocket({
      onMessage: ingestMessage,
      onOpen: () => {
        linkDown = false;
        setWebSocketConnected(true);
        clearNotification("link");
      },
      onClose: () => {
        setWebSocketConnected(false);
        if (!linkDown) notify({ key: "link", level: "urgent", message: "Live link lost" });
        linkDown = true;
      }
    });
    return () => {
      disconnect();
      setWebSocketConnected(false);
      clearNotification("link");
    };
  }, [ingestMessage, setWebSocketConnected]);

  return Boolean(healthQuery.data?.ok) && !healthQuery.isError;
}
