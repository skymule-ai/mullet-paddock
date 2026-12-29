import { ChevronRight, Plus, SendHorizontal, X } from "lucide-react";
import { useState, type FormEvent, type KeyboardEvent } from "react";

import type { ChatCommand } from "../../api/duetto";
import { useChatStore, type ChatItem } from "../../features/chat/chatStore";
import { toolTitle } from "../../features/chat/toolText";
import { Card } from "../ui/Card";
import { IconButton } from "../ui/IconButton";
import { useFollowNewest } from "../ui/useFollowNewest";
import { ModelPicker } from "./ModelPicker";
import { Picture } from "./Picture";

type ToolItem = Extract<ChatItem, { kind: "tool" }>;
type ApprovalItem = Extract<ChatItem, { kind: "approval" }>;

/**
 * One tool call, said in words, on a line that opens on its name, arguments and result. Its pictures
 * show as thumbnails under it.
 *
 * @param props.unfinished - What a call without a result is doing.
 */
function ToolRow({ item, unfinished }: { item: ToolItem; unfinished: "waiting" | "running" }) {
  const { result } = item;
  const outcome = result ? (result.ok ? "ok" : "failed") : unfinished;
  const title = toolTitle(item.name, item.args);
  return (
    <div className="chat-tool">
      <details>
        <summary>
          <ChevronRight size={14} />
          <span className="chat-tool-title">{title}</span>
          <span className="chat-tool-brief">{result?.summary}</span>
          <span className="chat-outcome" data-outcome={outcome}>
            {outcome}
          </span>
        </summary>
        <pre>{`${item.name} ${item.args}`}</pre>
        {result && <pre>{result.summary}</pre>}
      </details>
      {result && result.images.length > 0 && (
        <div className="chat-pictures">
          {result.images.map((image, index) => (
            <Picture key={index} src={image} alt={`Picture: ${title}`} />
          ))}
        </div>
      )}
    </div>
  );
}

/** The model's text with the bold and `code` it likes to use; its lists read well as they are. */
function ModelText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/).map((part, index) => {
        // split puts what matched at the odd places; a mark left open is in the text between.
        if (index % 2 === 0) return part;
        return part.startsWith("`") ? <code key={index}>{part.slice(1, -1)}</code> : <strong key={index}>{part.slice(2, -2)}</strong>;
      })}
    </>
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
 * the flights that wait for the operator.
 */
export function ChatPanel({ send, onClose }: ChatPanelProps) {
  const { connected, offlineReason, models, model, busy, items } = useChatStore();
  const [draft, setDraft] = useState("");
  const follow = useFollowNewest<HTMLDivElement>(items);
  const modelReady = models.some(({ name, ready }) => name === model && ready);
  // While a flight waits for approval, the calls asked for together with it wait too.
  const asking = items.some((item) => item.kind === "approval" && item.approved === undefined);
  const unfinished = asking ? "waiting" : "running";
  const working = connected && busy && !asking;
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
            {item.kind === "text" ? <ModelText text={item.text} /> : item.text}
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
        <ModelPicker models={models} model={model} disabled={!connected || busy} onChoose={(name) => send({ type: "model", name })} />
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
      <form className="chat-compose" data-working={working || undefined} onSubmit={submit}>
        <textarea aria-label="Message" placeholder="Ask the drones to do something" rows={2} value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={onKeyDown} />
        <button type="submit" className="btn btn-primary chat-send" aria-label="Send" title="Send" disabled={!canSend}>
          <SendHorizontal size={16} />
        </button>
      </form>
    </aside>
  );
}
