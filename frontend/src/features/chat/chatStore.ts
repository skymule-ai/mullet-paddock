import { create } from "zustand";

import type { AgentMessage, ChatEvent, ChatMode, ChatModel, PlanStep, PlanStepState } from "../../api/duetto";

/** One entry of the conversation as it is drawn: a call and its result are one. */
export type ChatItem =
  | { kind: "user" | "model_changed" | "text" | "error" | "stopped"; text: string }
  | { kind: "tool"; id: string; name: string; args: string; result?: { ok: boolean; summary: string; images: string[] } }
  /** `approved` is missing while it waits for the operator. */
  | {
      kind: "approval";
      id: string;
      calls: string[];
      plan?: boolean;
      why?: string;
      approved?: boolean;
      steps?: (PlanStep | null)[];
      /** By line: a step without one is still to come. */
      states?: Record<number, PlanStepState>;
    }
  | { kind: "auto"; calls: string[]; by: ChatMode; steps?: (PlanStep | null)[]; states?: Record<number, PlanStepState> };

export type ApprovalItem = Extract<ChatItem, { kind: "approval" }>;
/** Flights that the map can draw, asked or not. */
export type FlightsItem = Extract<ChatItem, { kind: "approval" | "auto" }>;

const hasFlights = (item: ChatItem): item is FlightsItem => (item.kind === "approval" || item.kind === "auto") && Boolean(item.steps?.length);

interface ChatStoreState {
  connected: boolean;
  /** Why the server closed the connection, if it said so. */
  offlineReason: string;
  models: ChatModel[];
  model: string;
  mode: ChatMode;
  busy: boolean;
  /** The name of the model being loaded: until it is there nobody answers. */
  loading: string | null;
  /** Oldest first. */
  items: ChatItem[];
  /** The line of the flights on the map that the operator points at, in the chat or on the map. */
  litLine: number | null;
  setLitLine: (line: number | null) => void;
  setConnected: (connected: boolean, reason?: string) => void;
  ingest: (message: AgentMessage) => void;
}

function withEvent(items: ChatItem[], event: ChatEvent): ChatItem[] {
  switch (event.type) {
    case "model_changed":
      return [...items, { kind: event.type, text: `${event.previous} → ${event.current}` }];
    case "user":
    case "text":
      return [...items, { kind: event.type, text: event.text }];
    case "error":
      return [...items, { kind: "error", text: event.message }];
    case "stopped":
      // A stop that did not reach every drone must not read as done.
      return [...items, { kind: event.ok ? "stopped" : "error", text: event.summary }];
    case "tool_call":
      return [...items, { kind: "tool", id: event.id, name: event.name, args: event.args }];
    case "tool_result": {
      const { ok, summary, images } = event;
      return items.map((item) => (item.kind === "tool" && item.id === event.id ? { ...item, result: { ok, summary, images } } : item));
    }
    case "approval":
      return [...items, { kind: "approval", id: event.id, calls: event.calls, plan: event.plan, why: event.why, steps: event.steps }];
    case "plan_step": {
      const at = items.map((item) => hasFlights(item) && (item.kind === "auto" || item.approved === true)).lastIndexOf(true);
      return items.map((item, index) =>
        index === at && hasFlights(item) ? { ...item, states: { ...item.states, [event.line]: event.state } } : item
      );
    }
    case "auto":
      return [...items, { kind: "auto", calls: event.calls, by: event.by, steps: event.steps }];
    case "approval_closed":
      return items.map((item) => (item.kind === "approval" && item.id === event.id ? { ...item, approved: event.approved } : item));
    default:
      // A newer server may send more than this page knows.
      return items;
  }
}

/** The flights to draw on the map, a plan or not: those that wait for an answer, or those being flown. */
export function flightsOnMap({ items, busy }: Pick<ChatStoreState, "items" | "busy">): FlightsItem | undefined {
  if (!busy) return undefined;
  const last = items.slice(items.map(({ kind }) => kind).lastIndexOf("user") + 1).filter(hasFlights).pop();
  return last?.kind === "approval" && last.approved === false ? undefined : last;
}

/** The conversation, exactly as the server tells it: nothing is added here before it says so. */
export const useChatStore = create<ChatStoreState>((set) => ({
  connected: false,
  offlineReason: "",
  models: [],
  model: "",
  mode: "ask",
  busy: false,
  loading: null,
  items: [],
  litLine: null,
  setLitLine: (litLine) => set({ litLine }),
  setConnected: (connected, reason = "") => set({ connected, offlineReason: reason }),
  ingest: (message) =>
    set((state) => {
      switch (message.type) {
        case "state":
          return { models: message.models, model: message.model, mode: message.mode, busy: message.busy, loading: message.loading };
        case "history":
          return { items: message.events.reduce(withEvent, []) };
        default:
          return { items: withEvent(state.items, message) };
      }
    })
}));
