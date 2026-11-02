import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { gatewayClient } from "../../api/client";
import { connectGatewaySocket } from "../../api/websocket";
import { useDroneStore } from "./droneStore";

/**
 * Keeps the drone store fed for as long as the app runs: health and fleet polling, and the live
 * WebSocket.
 *
 * @returns Whether the gateway answers its health check.
 */
export function useGatewayLink(): boolean {
  const setInitialDrones = useDroneStore((state) => state.setInitialDrones);
  const setWebSocketConnected = useDroneStore((state) => state.setWebSocketConnected);
  const ingestMessage = useDroneStore((state) => state.ingestMessage);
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

  return Boolean(healthQuery.data?.ok) && !healthQuery.isError;
}
