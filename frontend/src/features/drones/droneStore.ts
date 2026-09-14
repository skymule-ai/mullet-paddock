import { create } from "zustand";

import type { DroneEvent, DroneStatus, GatewayHealth, GatewayMessage } from "./droneTypes";

// ~2 minutes of track at the gateway's 5 Hz per-drone broadcast.
export const TRAIL_POINTS = 600;

export type LonLat = [number, number];

interface DroneStoreState {
  drones: Record<string, DroneStatus>;
  // Recent [lon, lat] track per drone, oldest first, for the map.
  trails: Record<string, LonLat[]>;
  events: DroneEvent[];
  gateway: GatewayHealth | null;
  selectedDroneId: string | null;
  websocketConnected: boolean;
  lastUpdateAt: string | null;
  setInitialDrones: (drones: DroneStatus[]) => void;
  selectDrone: (id: string) => void;
  setWebSocketConnected: (connected: boolean) => void;
  ingestMessage: (message: GatewayMessage) => void;
}

function appendTrail(trails: Record<string, LonLat[]>, drone: DroneStatus): Record<string, LonLat[]> {
  if (!drone.global_position_valid || drone.lat === null || drone.lon === null) return trails;
  const trail = trails[drone.id] ?? [];
  const last = trail[trail.length - 1];
  if (last && last[0] === drone.lon && last[1] === drone.lat) return trails;
  return { ...trails, [drone.id]: [...trail, [drone.lon, drone.lat] as LonLat].slice(-TRAIL_POINTS) };
}

export const useDroneStore = create<DroneStoreState>((set) => ({
  drones: {},
  trails: {},
  events: [],
  gateway: null,
  selectedDroneId: null,
  websocketConnected: false,
  lastUpdateAt: null,
  setInitialDrones: (drones) =>
    set((state) => {
      const nextDrones: Record<string, DroneStatus> = {};
      for (const drone of drones) nextDrones[drone.id] = drone;
      const selectedDroneId = state.selectedDroneId && nextDrones[state.selectedDroneId] ? state.selectedDroneId : drones[0]?.id ?? null;
      return {
        drones: nextDrones,
        selectedDroneId,
        lastUpdateAt: new Date().toISOString()
      };
    }),
  selectDrone: (id) => set({ selectedDroneId: id }),
  setWebSocketConnected: (connected) => set({ websocketConnected: connected }),
  ingestMessage: (message) =>
    set((state) => {
      const lastUpdateAt = new Date().toISOString();
      if (message.type === "drone_status") {
        return {
          drones: { ...state.drones, [message.data.id]: message.data },
          trails: appendTrail(state.trails, message.data),
          selectedDroneId: state.selectedDroneId ?? message.data.id,
          lastUpdateAt
        };
      }
      if (message.type === "drone_event") {
        return { events: [message.data, ...state.events].slice(0, 100), lastUpdateAt };
      }
      if (message.type === "drone_removed") {
        const nextDrones = { ...state.drones };
        const nextTrails = { ...state.trails };
        delete nextDrones[message.data.drone_id];
        delete nextTrails[message.data.drone_id];
        return {
          drones: nextDrones,
          trails: nextTrails,
          selectedDroneId: state.selectedDroneId === message.data.drone_id ? null : state.selectedDroneId,
          lastUpdateAt
        };
      }
      if (message.type === "gateway_status") {
        return { gateway: message.data, lastUpdateAt };
      }
      return { lastUpdateAt };
    })
}));
