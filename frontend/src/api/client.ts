import type { ActionResponse, DroneEvent, DroneStatus, GatewayHealth, LandRequest, TakeoffRequest } from "../features/drones/droneTypes";

export const gatewayUrl = import.meta.env.VITE_GATEWAY_URL ?? "http://localhost:8000";

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${gatewayUrl}${path}`, {
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init
  });
  if (!response.ok) {
    throw new Error(`Gateway request failed: ${response.status}`);
  }
  return response.json() as Promise<T>;
}

export const gatewayClient = {
  health: () => requestJson<GatewayHealth>("/api/health"),
  listDrones: () => requestJson<DroneStatus[]>("/api/drones"),
  getDrone: (droneId: string) => requestJson<DroneStatus>(`/api/drones/${droneId}`),
  connect: (droneId: string) => requestJson<ActionResponse>(`/api/drones/${droneId}/connect`, { method: "POST" }),
  disconnect: (droneId: string) => requestJson<ActionResponse>(`/api/drones/${droneId}/disconnect`, { method: "POST" }),
  takeoff: (droneId: string, payload: TakeoffRequest) =>
    requestJson<ActionResponse>(`/api/drones/${droneId}/takeoff`, { method: "POST", body: JSON.stringify(payload) }),
  enableOffboard: (droneId: string) => requestJson<ActionResponse>(`/api/drones/${droneId}/enable-offboard`, { method: "POST" }),
  disableOffboard: (droneId: string) => requestJson<ActionResponse>(`/api/drones/${droneId}/disable-offboard`, { method: "POST" }),
  land: (droneId: string, payload: LandRequest) =>
    requestJson<ActionResponse>(`/api/drones/${droneId}/land`, { method: "POST", body: JSON.stringify(payload) }),
  cancel: (droneId: string) => requestJson<ActionResponse>(`/api/drones/${droneId}/cancel`, { method: "POST" }),
  events: (droneId: string) => requestJson<DroneEvent[]>(`/api/drones/${droneId}/events`)
};
