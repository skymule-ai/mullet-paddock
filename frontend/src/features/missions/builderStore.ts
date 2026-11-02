import { create } from "zustand";

import type { FrameworkEntry } from "./frameworks";

interface BuilderState {
  /** The framework whose builder is open, or `null` on the picker. */
  framework: FrameworkEntry | null;
  /** The target drone: an id, `null` for building offline, `undefined` to follow the selected drone. */
  droneId: string | null | undefined;
  setFramework: (framework: FrameworkEntry | null) => void;
  setDroneId: (droneId: string | null) => void;
}

/**
 * Which builder is open and for which drone, kept outside the page so that going to Fly and back
 * returns to the same place.
 */
export const useBuilderStore = create<BuilderState>((set) => ({
  framework: null,
  droneId: undefined,
  setFramework: (framework) => set({ framework }),
  setDroneId: (droneId) => set({ droneId })
}));
