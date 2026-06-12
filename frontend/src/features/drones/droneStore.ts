import { create } from "zustand";

import type { ActionResponse, DroneEvent, DroneStatus, GatewayHealth, GatewayMessage } from "./droneTypes";

interface DroneStoreState {
  drones: Record<string, DroneStatus>;
  events: DroneEvent[];
  gateway: GatewayHealth | null;
  selectedDroneId: string | null;
  websocketConnected: boolean;
  lastUpdateAt: string | null;
  lastActionResponse: ActionResponse | null;
  recentMessages: GatewayMessage[];
  setInitialDrones: (drones: DroneStatus[]) => void;
  selectDrone: (id: string) => void;
  setWebSocketConnected: (connected: boolean) => void;
  ingestMessage: (message: GatewayMessage) => void;
  setLastActionResponse: (response: ActionResponse) => void;
}

export const useDroneStore = create<DroneStoreState>((set) => ({
  drones: {},
  events: [],
  gateway: null,
  selectedDroneId: null,
  websocketConnected: false,
  lastUpdateAt: null,
  lastActionResponse: null,
  recentMessages: [],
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
      const recentMessages = [message, ...state.recentMessages].slice(0, 20);
      if (message.type === "drone_status") {
        return {
          drones: { ...state.drones, [message.data.id]: message.data },
          selectedDroneId: state.selectedDroneId ?? message.data.id,
          recentMessages,
          lastUpdateAt: new Date().toISOString()
        };
      }
      if (message.type === "drone_event") {
        return {
          events: [message.data, ...state.events].slice(0, 100),
          recentMessages,
          lastUpdateAt: new Date().toISOString()
        };
      }
      if (message.type === "drone_removed") {
        const nextDrones = { ...state.drones };
        delete nextDrones[message.data.drone_id];
        return {
          drones: nextDrones,
          selectedDroneId: state.selectedDroneId === message.data.drone_id ? null : state.selectedDroneId,
          recentMessages,
          lastUpdateAt: new Date().toISOString()
        };
      }
      if (message.type === "gateway_status") {
        return { gateway: message.data, recentMessages, lastUpdateAt: new Date().toISOString() };
      }
      return { recentMessages, lastUpdateAt: new Date().toISOString() };
    }),
  setLastActionResponse: (response) => set({ lastActionResponse: response })
}));
