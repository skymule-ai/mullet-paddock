import { OctagonX, Plus, SendHorizontal, X } from "lucide-react";
import { useState, type FormEvent, type KeyboardEvent } from "react";

import type { ChatCommand } from "../../api/duetto";
import { useChatStore, type ChatItem } from "../../features/chat/chatStore";
import { Card } from "../ui/Card";
import { IconButton } from "../ui/IconButton";
import { useFollowNewest } from "../ui/useFollowNewest";

type ToolItem = Extract<ChatItem, { kind: "tool" }>;
type ApprovalItem = Extract<ChatItem, { kind: "approval" }>;

/**
 * One tool call on a line that opens on its arguments and result. Pictures always show.
 *
 * @param props.unfinished - What a call without a result is doing.
 */
function ToolRow({ item, unfinished }: { item: ToolItem; unfinished: "waiting" | "running" }) {
  const { result } = item;
  const outcome = result ? (result.ok ? "ok" : "failed") : unfinished;
  return (
    <div className="chat-tool">
      <details>
        <summary>
          <b>{item.name}</b>
          <span className="chat-tool-brief">{result?.summary ?? item.args}</span>
          <span className="chat-outcome" data-outcome={outcome}>
            {outcome}
          </span>
        </summary>
        <pre>{item.args}</pre>
        {result && <pre>{result.summary}</pre>}
      </details>
      {result?.images.map((image, index) => <img key={index} src={image} alt={`Picture from ${item.name} ${item.args}`} />)}
    </div>
  );
}

interface ApprovalCardProps {
  item: ApprovalItem;
  connected: boolean;
  onAnswer: (approve: boolean) => void;
}

/** The flights the model asks for. They start only from here, all of them or none. */
function ApprovalCard({ item, connected, onAnswer }: ApprovalCardProps) {
  // One answer per request; the server closes it a moment later.
  const [answered, setAnswered] = useState(false);

  function answer(approve: boolean) {
    setAnswered(true);
    onAnswer(approve);
  }

  const waiting = item.approved === undefined;
  return (
    <Card title={waiting ? "Approve this flight?" : item.approved ? "Flight approved" : "Flight not approved"} label="Flight approval" className="chat-approval">
      <ul>
        {item.calls.map((call, index) => (
          <li key={index}>{call}</li>
        ))}
      </ul>
      {waiting && (
        <div className="chat-answers">
          <button type="button" className="btn" disabled={answered || !connected} onClick={() => answer(false)}>
            Reject
          </button>
          <button type="button" className="btn btn-primary" disabled={answered || !connected} onClick={() => answer(true)}>
            Approve
          </button>
        </div>
      )}
    </Card>
  );
}

interface ChatPanelProps {
  send: (command: ChatCommand) => void;
  onClose: () => void;
}

/**
 * The chat with the model that flies the simulated drones: what was said, the tools it called, and
 * the flights that wait for the operator. Stop is always in the same place, and works while the
 * model does nothing too.
 */
export function ChatPanel({ send, onClose }: ChatPanelProps) {
  const { connected, offlineReason, models, model, busy, items } = useChatStore();
  const [draft, setDraft] = useState("");
  const follow = useFollowNewest<HTMLDivElement>(items);
  const modelReady = models.some(({ name, ready }) => name === model && ready);
  // While a flight waits for approval, the calls asked for together with it wait too.
  const asking = items.some((item) => item.kind === "approval" && item.approved === undefined);
  const unfinished = asking ? "waiting" : "running";
  const canSend = connected && !busy && modelReady && draft.trim() !== "";

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canSend) return;
    send({ type: "user", text: draft.trim() });
    setDraft("");
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  }

  function renderItem(item: ChatItem) {
    switch (item.kind) {
      case "tool":
        return <ToolRow item={item} unfinished={unfinished} />;
      case "approval":
        return <ApprovalCard item={item} connected={connected} onAnswer={(approve) => send({ type: approve ? "approve" : "reject", id: item.id })} />;
      case "stopped":
        return <p className="chat-message" data-kind="stopped">{`Stopped\n${item.text}`}</p>;
      default:
        return (
          <p className="chat-message" data-kind={item.kind}>
            {item.text}
          </p>
        );
    }
  }

  let note = "";
  if (!connected) note = `Chat offline${offlineReason && `: ${offlineReason}`}. To stop a drone use Hold in Fly.`;
  else if (!modelReady) note = "No model is loaded: run make vlm in mullet-duetto.";
  else if (busy) note = asking ? "Waiting for your answer" : "Working...";

  return (
    <aside className="chat" aria-label="Chat">
      <header className="chat-header">
        <select aria-label="Model" value={model} disabled={!connected || busy} onChange={(event) => send({ type: "model", name: event.target.value })}>
          {models.map(({ name, ready }) => (
            <option key={name} value={name} disabled={!ready}>
              {ready ? name : `${name} (not loaded)`}
            </option>
          ))}
        </select>
        <IconButton label="New chat" disabled={!connected || busy} onClick={() => send({ type: "reset" })}>
          <Plus size={16} />
        </IconButton>
        <IconButton label="Close chat" onClick={onClose}>
          <X size={16} />
        </IconButton>
      </header>
      <div className="chat-items" role="log" aria-label="Conversation" {...follow}>
        {items.length === 0 && <p className="card-empty">Ask for something: "take off with uav_1", "what do you see?"</p>}
        {items.map((item, index) => (
          <div key={"id" in item ? item.id : index}>{renderItem(item)}</div>
        ))}
      </div>
      <p className="chat-note" role="status">
        {note}
      </p>
      <form className="chat-compose" onSubmit={submit}>
        <textarea aria-label="Message" rows={2} value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={onKeyDown} />
        <button type="submit" className="btn btn-primary" aria-label="Send" title="Send" disabled={!canSend}>
          <SendHorizontal size={16} />
        </button>
      </form>
      <button type="button" className="btn btn-command chat-stop" disabled={!connected} title="Hold every drone and give up the request" onClick={() => send({ type: "stop" })}>
        <OctagonX size={18} /> Stop all drones
      </button>
    </aside>
  );
}
