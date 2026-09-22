import type {
  ActionResponse,
  DroneCommand,
  DroneEvent,
  DroneStatus,
  GatewayHealth,
  StoredMission,
  TakeoffRequest
} from "../features/drones/droneTypes";

export const gatewayUrl = import.meta.env.VITE_GATEWAY_URL ?? "http://localhost:8000";

const COMMAND_ROUTES: Record<DroneCommand, string> = {
  takeoff: "takeoff",
  land: "land",
  return_home: "return-home",
  start_mission: "start-mission",
  hold: "hold",
  start_recording: "recording/start",
  stop_recording: "recording/stop"
};

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${gatewayUrl}${path}`, {
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init
  });
  if (!response.ok) {
    // FastAPI puts the reason in `detail`; show it rather than a bare status code.
    const detail = await response.json().then((body) => body?.detail, () => undefined);
    throw new Error(typeof detail === "string" ? detail : `Gateway request failed: ${response.status}`);
  }
  return response.json() as Promise<T>;
}

export const gatewayClient = {
  health: () => requestJson<GatewayHealth>("/api/health"),
  listDrones: () => requestJson<DroneStatus[]>("/api/drones"),
  getDrone: (droneId: string) => requestJson<DroneStatus>(`/api/drones/${droneId}`),
  connect: (droneId: string) => requestJson<ActionResponse>(`/api/drones/${droneId}/connect`, { method: "POST" }),
  disconnect: (droneId: string) => requestJson<ActionResponse>(`/api/drones/${droneId}/disconnect`, { method: "POST" }),
  command: (droneId: string, command: DroneCommand, takeoff?: TakeoffRequest) =>
    requestJson<ActionResponse>(`/api/drones/${droneId}/${COMMAND_ROUTES[command]}`, {
      method: "POST",
      body: takeoff ? JSON.stringify(takeoff) : undefined
    }),
  events: (droneId: string) => requestJson<DroneEvent[]>(`/api/drones/${droneId}/events`),
  // Hands a spec to one framework on the drone; acceptance only starts its preflight.
  loadMission: (droneId: string, framework: string, spec: Record<string, unknown>) =>
    requestJson<ActionResponse>(`/api/drones/${droneId}/missions/${framework}/load`, {
      method: "POST",
      body: JSON.stringify({ spec })
    }),
  // The specs a framework accepted on the drone, newest first; the drone is the mission library.
  storedMissions: (droneId: string, framework: string) =>
    requestJson<StoredMission[]>(`/api/drones/${droneId}/missions/${framework}/stored`),
  // Downloads basemap and terrain tiles over a WGS84 box into the gateway's cache for offline use.
  prefetchTiles: (box: { west: number; south: number; east: number; north: number }) =>
    requestJson<{ tiles: number; failed: number }>("/api/tiles/prefetch", { method: "POST", body: JSON.stringify(box) })
};
