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
  /** Loaded: only such a model can be chosen. */
  ready: boolean;
}

/** What makes up the conversation; the server sends it all again to a page that reconnects. */
export type ChatEvent =
  | { type: "user" | "text"; text: string }
  | { type: "error"; message: string }
  | { type: "stopped"; ok: boolean; summary: string }
  | { type: "tool_call"; id: string; name: string; args: string }
  | { type: "tool_result"; id: string; ok: boolean; summary: string; images: string[] }
  | { type: "approval"; id: string; calls: string[] }
  | { type: "approval_closed"; id: string; approved: boolean };

export type AgentMessage =
  | ChatEvent
  | { type: "history"; events: ChatEvent[] }
  | { type: "state"; models: ChatModel[]; model: string; busy: boolean };

export type ChatCommand =
  | { type: "user"; text: string }
  | { type: "approve" | "reject"; id: string }
  | { type: "model"; name: string }
  | { type: "stop" | "reset" };
