// The chat server of mullet-duetto, whose AGENTS.md defines these messages. Only its simulator has
// one, so VITE_AGENT_URL has no default and without it Paddock shows no chat.

export interface ChatModel {
  name: string;
  /** What the operator reads, such as "Qwen4". */
  label: string;
  /** Size and quantisation, one short line. */
  detail: string;
  /** Who made it, such as "qwen" or "meta"; picks the icon. */
  provider: string;
  /** Loaded: it can answer now. */
  ready: boolean;
  /** The server can load it, in place of the one there is. */
  loadable: boolean;
  /** The host of an outside provider, which is sent the whole chat; null for a model of ours. */
  outside: string | null;
}

/** Which flights wait for the operator: every one, those outside an approved plan, or the risky ones. */
export type ChatMode = "ask" | "plan" | "risky";

/** A flight as the map draws it. */
export interface PlanStep {
  drone: string;
  tool: string;
  /** [lon, lat] points: one alone for a flight that stays, none while it is still to be decided. */
  path: [number, number][];
}

export type PlanStepState = "flying" | "done" | "failed";

/** What makes up the conversation; the server sends it all again to a page that reconnects. */
export type ChatEvent =
  | { type: "model_changed"; previous: string; current: string }
  | { type: "user" | "text"; text: string }
  | { type: "error"; message: string }
  | { type: "stopped"; ok: boolean; summary: string }
  | { type: "tool_call"; id: string; name: string; args: string }
  | { type: "tool_result"; id: string; ok: boolean; summary: string; images: string[] }
  /**
   * `plan` asks for a whole plan; `why` says why the mode did not let it through. `steps` follows
   * `calls`, with null for a line that is no flight or not of the plan. It is empty while another plan is under way.
   */
  | { type: "approval"; id: string; calls: string[]; plan?: boolean; why?: string; steps?: (PlanStep | null)[] }
  /** How far the flight on that line, from 0, is: of the last allowed request with steps. */
  | { type: "plan_step"; line: number; state: PlanStepState }
  /** Flights that start without a question, by the mode `by`. */
  | { type: "auto"; calls: string[]; by: ChatMode; steps?: (PlanStep | null)[] }
  | { type: "approval_closed"; id: string; approved: boolean };

export type AgentMessage =
  | ChatEvent
  | { type: "history"; events: ChatEvent[] }
  | { type: "state"; models: ChatModel[]; model: string; mode: ChatMode; busy: boolean; loading: string | null };

export type ChatCommand =
  | { type: "user"; text: string }
  | { type: "approve" | "reject"; id: string }
  /** `consent` is the operator's yes to an outside model: without it the server refuses. */
  | { type: "model"; name: string; consent?: true }
  | { type: "load"; name: string }
  | { type: "mode"; name: ChatMode }
  | { type: "stop" | "reset" };
