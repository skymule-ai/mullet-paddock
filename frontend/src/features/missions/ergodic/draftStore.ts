import { create } from "zustand";

import type { LatLon } from "../geo";
import { newDraft, type Draft, type ItemRef } from "./draft";

export const STEPS = ["environment", "obstacles", "density", "mission"] as const;
export type Step = (typeof STEPS)[number];
/** `select` edits existing items through their handles; the others draw a new item. */
export type Tool = "select" | "rect" | "polygon" | "circle" | "blob";
export type View = "2d" | "3d";

// ponytail: bounded undo history; raise it if operators run out while drawing large sites.
const HISTORY_LIMIT = 100;

interface DraftStoreState {
  draft: Draft;
  past: Draft[];
  future: Draft[];
  /** The draft a drag started from, committed as one undo step when the drag ends. */
  dragOrigin: Draft | null;
  step: Step;
  tool: Tool;
  view: View;
  /** Inspecting a stored mission: nothing can be edited until it is copied. */
  readOnly: boolean;
  /** Basemap buildings touching the area become obstacles, refreshed on every area edit. */
  mapBuildings: boolean;
  /** The obstacle or Gaussian open in the inspector and highlighted on the map. */
  selected: ItemRef | null;
  /**
   * Replaces the whole draft and forgets the history (new mission, opened file, stored spec).
   * Building import starts on only for a mission without obstacles, so reopening a spec never
   * adds its buildings a second time.
   */
  reset: (draft: Draft, readOnly?: boolean) => void;
  /** Applies one edit as its own undo step. */
  edit: (next: Draft) => void;
  /** Shows an in-progress drag without touching the history. */
  preview: (next: Draft) => void;
  /** Ends a drag: everything previewed since it started becomes one undo step. */
  commit: () => void;
  undo: () => void;
  redo: () => void;
  /** Erases the drawing (area, obstacles, blobs), keeping the settings; undoable. */
  clear: () => void;
  setStep: (step: Step) => void;
  setTool: (tool: Tool) => void;
  setView: (view: View) => void;
  setMapBuildings: (enabled: boolean) => void;
  select: (item: ItemRef | null) => void;
}

/**
 * The selection after the draft changes. References are positions, so one survives only while its
 * list keeps its length: removing or restoring an item would leave it naming a different one.
 */
function keptSelection(selected: ItemRef | null, before: Draft, after: Draft): ItemRef | null {
  if (!selected) return null;
  const list = (draft: Draft) => (selected.layer === "blob" ? draft.blobs : draft.obstacles);
  return list(before).length === list(after).length ? selected : null;
}

/**
 * The draft of the ergodic builder, with undo/redo.
 */
export const useErgodicDraft = create<DraftStoreState>((set, get) => ({
  draft: newDraft([0, 0]),
  past: [],
  future: [],
  dragOrigin: null,
  step: "environment",
  tool: "rect",
  view: "2d",
  readOnly: false,
  mapBuildings: true,
  selected: null,
  reset: (draft, readOnly = false) =>
    set({
      draft,
      past: [],
      future: [],
      dragOrigin: null,
      readOnly,
      mapBuildings: draft.obstacles.length === 0,
      selected: null,
      step: "environment",
      tool: draft.area ? "select" : "rect"
    }),
  edit: (next) => {
    const { draft, past, readOnly, selected } = get();
    if (readOnly || next === draft) return;
    set({ draft: next, past: [...past, draft].slice(-HISTORY_LIMIT), future: [], selected: keptSelection(selected, draft, next) });
  },
  preview: (next) => {
    const { draft, dragOrigin, readOnly } = get();
    if (readOnly) return;
    set({ draft: next, dragOrigin: dragOrigin ?? draft });
  },
  commit: () => {
    const { draft, past, dragOrigin } = get();
    if (!dragOrigin) return;
    if (dragOrigin === draft) return set({ dragOrigin: null });
    set({ past: [...past, dragOrigin].slice(-HISTORY_LIMIT), future: [], dragOrigin: null });
  },
  undo: () => {
    const { draft, past, future, selected } = get();
    const previous = past[past.length - 1];
    if (!previous) return;
    set({ draft: previous, past: past.slice(0, -1), future: [draft, ...future], selected: keptSelection(selected, draft, previous) });
  },
  redo: () => {
    const { draft, past, future, selected } = get();
    const [next, ...rest] = future;
    if (!next) return;
    set({ draft: next, past: [...past, draft], future: rest, selected: keptSelection(selected, draft, next) });
  },
  clear: () => {
    const { draft, edit } = get();
    edit({ ...draft, area: null, obstacles: [], blobs: [] });
    set({ step: "environment", tool: "rect" });
  },
  setStep: (step) => set({ step, tool: defaultTool(step, get().draft), selected: null }),
  setTool: (tool) => set(tool === "select" ? { tool } : { tool, selected: null }),
  setView: (view) => set({ view }),
  setMapBuildings: (mapBuildings) => set({ mapBuildings }),
  select: (selected) => set({ selected })
}));

/**
 * The tool a step opens with: draw when there is nothing to edit yet.
 *
 * @param step - The builder step.
 * @param draft - The mission.
 * @returns The tool.
 */
export function defaultTool(step: Step, draft: Draft): Tool {
  switch (step) {
    case "environment":
      return draft.area ? "select" : "rect";
    case "obstacles":
      return draft.obstacles.length ? "select" : "rect";
    case "density":
      return draft.blobs.length ? "select" : "blob";
    case "mission":
      return "select";
  }
}

/**
 * Starts a fresh mission around an anchor.
 *
 * @param anchor - Local frame origin, `[lat, lon]`.
 */
export function startNewDraft(anchor: LatLon): void {
  useErgodicDraft.getState().reset(newDraft(anchor));
}
