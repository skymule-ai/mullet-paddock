import { create } from "zustand";

import type { DroneEvent, DroneStatus, GatewayHealth, GatewayMessage } from "./droneTypes";

// ~2 minutes of track at the gateway's 5 Hz per-drone broadcast (`broadcast_period_s` in gateway.yaml).
export const TRAIL_POINTS = 600;

// As many events as the gateway keeps and replays on connect (`event_history` in gateway.yaml).
export const EVENT_HISTORY = 500;

export type LonLat = [number, number];

interface DroneStoreState {
  drones: Record<string, DroneStatus>;
  // Recent [lon, lat] track per drone, oldest first, for the map.
  trails: Record<string, LonLat[]>;
  // The event log, oldest first.
  events: DroneEvent[];
  gateway: GatewayHealth | null;
  selectedDroneId: string | null;
  websocketConnected: boolean;
  setInitialDrones: (drones: DroneStatus[]) => void;
  selectDrone: (id: string) => void;
  /** Selects a drone, or no drone if it was the selected one. */
  toggleDrone: (id: string) => void;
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

// The first drone to arrive is selected by itself. After that only the operator selects, or the next
// telemetry would undo a deselection.
const isEmpty = (drones: Record<string, DroneStatus>) => Object.keys(drones).length === 0;

export const useDroneStore = create<DroneStoreState>((set) => ({
  drones: {},
  trails: {},
  events: [],
  gateway: null,
  selectedDroneId: null,
  websocketConnected: false,
  setInitialDrones: (drones) =>
    set((state) => {
      const nextDrones: Record<string, DroneStatus> = {};
      for (const drone of drones) nextDrones[drone.id] = drone;
      const kept = state.selectedDroneId && nextDrones[state.selectedDroneId] ? state.selectedDroneId : null;
      const selectedDroneId = isEmpty(state.drones) ? drones[0]?.id ?? null : kept;
      return {
        drones: nextDrones,
        selectedDroneId
      };
    }),
  selectDrone: (id) => set({ selectedDroneId: id }),
  toggleDrone: (id) => set((state) => ({ selectedDroneId: state.selectedDroneId === id ? null : id })),
  setWebSocketConnected: (connected) => set({ websocketConnected: connected }),
  ingestMessage: (message) =>
    set((state) => {
      if (message.type === "drone_status") {
        return {
          drones: { ...state.drones, [message.data.id]: message.data },
          trails: appendTrail(state.trails, message.data),
          selectedDroneId: isEmpty(state.drones) ? message.data.id : state.selectedDroneId
        };
      }
      if (message.type === "drone_event") {
        // A reconnect replays the gateway's backlog, so an event may arrive twice.
        if (state.events.some((event) => event.id === message.data.id)) return state;
        return { events: [...state.events, message.data].slice(-EVENT_HISTORY) };
      }
      if (message.type === "drone_removed") {
        const nextDrones = { ...state.drones };
        const nextTrails = { ...state.trails };
        delete nextDrones[message.data.drone_id];
        delete nextTrails[message.data.drone_id];
        return {
          drones: nextDrones,
          trails: nextTrails,
          selectedDroneId: state.selectedDroneId === message.data.drone_id ? null : state.selectedDroneId
        };
      }
      if (message.type === "gateway_status") {
        return { gateway: message.data };
      }
      return state;
    })
}));
