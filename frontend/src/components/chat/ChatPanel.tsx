import { ChevronRight, Plus, SendHorizontal, X } from "lucide-react";
import { Fragment, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";

import type { ChatCommand, ChatMode, ChatModel } from "../../api/duetto";
import { planOnMap, useChatStore, type ApprovalItem, type ChatItem } from "../../features/chat/chatStore";
import { toolTitle } from "../../features/chat/toolText";
import { groupTurns, type Placed, type ToolItem } from "../../features/chat/turns";
import { Card } from "../ui/Card";
import { IconButton } from "../ui/IconButton";
import { useFollowNewest } from "../ui/useFollowNewest";
import { ModelPicker } from "./ModelPicker";
import { Picture } from "./Picture";

const MODES: [ChatMode, string][] = [
  ["ask", "Ask every time"],
  ["plan", "Approve the plan"],
  ["risky", "Only risky moves"]
];

/**
 * One tool call, said in words, on a line that opens on its name, arguments and result.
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
    </div>
  );
}

/** Beside a turn's line; a sweep with its looks takes twenty, and they would fill the chat. */
const PICTURES_SHOWN = 3;

const counted = (count: number, what: string) => `${count} ${what}${count === 1 ? "" : "s"}`;

/**
 * A turn's work on one line, which opens on its rows, with its newest pictures small at its right and
 * the older ones after the rows.
 *
 * @param props.running - Whether the line says what is happening now rather than what was done.
 */
function Worked({ calls, running, children }: { calls: ToolItem[]; running: boolean; children: ReactNode }) {
  const pictures = calls.flatMap(({ id, name, args, result }) =>
    (result?.images ?? []).map((src, index) => ({ key: `${id}-${index}`, src, alt: `Picture: ${toolTitle(name, args)}` }))
  );
  const older = pictures.slice(0, -PICTURES_SHOWN);
  const now = calls.filter((call) => !call.result).pop();
  // A call that waits for the operator is not happening: the line must not read as if it were.
  const asking = useChatStore((state) => state.items.some((item) => item.kind === "approval" && item.approved === undefined));
  let line = `Worked: ${counted(calls.length, "step")}`;
  if (running && asking) line = "Paused";
  else if (running) line = now ? toolTitle(now.name, now.args) : "Working...";
  else if (pictures.length > 0) line += `, ${counted(pictures.length, "picture")}`;
  return (
    <div className="chat-worked">
      {pictures.length > 0 && (
        <div className="chat-pictures">
          {pictures.slice(-PICTURES_SHOWN).map(({ key, src, alt }) => (
            <Picture key={key} src={src} alt={alt} />
          ))}
        </div>
      )}
      <details className="chat-fold">
        <summary>
          <ChevronRight size={14} />
          <span className="chat-tool-title">{line}</span>
        </summary>
        <div className="chat-steps">
          {children}
          {older.length > 0 && (
            <div className="chat-older">
              {older.map(({ key, src, alt }) => (
                <Picture key={key} src={src} alt={alt} />
              ))}
            </div>
          )}
        </div>
      </details>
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

/** The flights, or the plan of them, the model asks for. A yes or a no is for all of it. */
function ApprovalCard({ item, connected, onAnswer }: ApprovalCardProps) {
  // One answer per request; the server closes it a moment later.
  const [answered, setAnswered] = useState(false);

  function answer(approve: boolean) {
    setAnswered(true);
    onAnswer(approve);
  }

  // Only the lines of the plan that is on the map point at something there.
  const onMap = useChatStore((state) => planOnMap(state) === item);
  const litLine = useChatStore((state) => (onMap ? state.litLine : null));
  const setLitLine = useChatStore((state) => state.setLitLine);
  const waiting = item.approved === undefined;
  const what = item.plan ? "Plan" : "Flight";
  const title = waiting ? `Approve this ${what.toLowerCase()}?` : `${what} ${item.approved ? "approved" : "not approved"}`;
  return (
    <Card title={title} label={`${what} approval`} className="chat-approval">
      {item.why && <p className="chat-why">{`Asked because: ${item.why.split("\n").join("; ")}`}</p>}
      <ul>
        {item.calls.map((call, index) =>
          onMap && item.steps?.[index]?.path.length ? (
            <li key={index} data-state={item.states?.[index]}>
              <button
                type="button"
                className="chat-step"
                aria-pressed={litLine === index}
                onClick={() => setLitLine(litLine === index ? null : index)}
              >
                {call}
              </button>
            </li>
          ) : (
            <li key={index} data-state={item.states?.[index]}>
              {call}
            </li>
          )
        )}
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

/** Loading takes the model on the GPU away and lasts a while; an outside one is sent the whole chat. */
function ChangeCard({ to, from, onAnswer }: { to: ChatModel; from: ChatModel; onAnswer: (yes: boolean) => void }) {
  const lost = from.outside ? "The model on our GPU, if there is one," : from.label;
  return (
    <Card title={to.outside ? `Send the chat to ${to.label}?` : `Load ${to.label}?`} className="chat-approval">
      <p className="chat-why">
        {to.outside
          ? `The chat leaves our network: all of it so far, and from here on every message and every picture of the drones, goes to ${to.outside}. On a free plan the provider may use them to train its models.`
          : `${lost} is unloaded first, and nobody answers until ${to.label} is ready: a minute or more. Every drone has to be on the ground.`}
      </p>
      <div className="chat-answers">
        <button type="button" className="btn" onClick={() => onAnswer(false)}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" onClick={() => onAnswer(true)}>
          {to.outside ? "Send" : "Load"}
        </button>
      </div>
    </Card>
  );
}

interface ChatPanelProps {
  send: (command: ChatCommand) => void;
  onClose: () => void;
}

/**
 * The chat with the model that flies the simulated drones: what was said, the tools it called, folded
 * into a line per turn, and the flights that wait for the operator.
 */
export function ChatPanel({ send, onClose }: ChatPanelProps) {
  const { connected, offlineReason, models, model, mode, busy, loading, items } = useChatStore();
  const [draft, setDraft] = useState("");
  const follow = useFollowNewest<HTMLDivElement>(items);
  const [wanted, setWanted] = useState<ChatModel | null>(null);
  const present = models.find(({ name }) => name === model);
  const modelReady = Boolean(present?.ready) && !loading;
  // Not shown while the server would refuse it, or when no model would be lost.
  const asked = connected && !busy && !loading && (modelReady || wanted?.outside) ? wanted : null;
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

  function choose(chosen: ChatModel) {
    // With nothing loaded there is nothing to lose.
    if (chosen.outside || (!chosen.ready && modelReady)) return setWanted(chosen);
    setWanted(null);
    send({ type: chosen.ready ? "model" : "load", name: chosen.name });
  }

  function answerChange(yes: boolean) {
    if (yes && asked) send(asked.outside ? { type: "model", name: asked.name, consent: true } : { type: "load", name: asked.name });
    setWanted(null);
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
      case "auto":
        return (
          <div className="chat-auto">
            <p>{item.by === "plan" ? "Flying as approved in the plan:" : "Nothing risky, flying without asking:"}</p>
            <ul>
              {item.calls.map((call, index) => (
                <li key={index}>{call}</li>
              ))}
            </ul>
          </div>
        );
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

  const row = ({ at, item }: Placed) => <div key={at}>{renderItem(item)}</div>;
  const turns = groupTurns(items);

  let note = "";
  if (!connected) note = `Chat offline${offlineReason && `: ${offlineReason}`}. To stop a drone use Hold in Fly.`;
  else if (loading) note = `Loading ${models.find(({ name }) => name === loading)?.label ?? loading}: it can take a minute or more.`;
  else if (!modelReady) note = "No model is loaded: choose one above.";
  else if (busy) note = asking ? "Waiting for your answer" : "Working...";
  else if (present?.outside) note = `This chat goes to ${present.outside}.`;

  return (
    <aside className="chat" aria-label="Chat">
      <header className="chat-header">
        <ModelPicker models={models} model={model} disabled={!connected || busy || loading !== null} onChoose={choose} />
        <IconButton label="New chat" disabled={!connected || busy} onClick={() => send({ type: "reset" })}>
          <Plus size={16} />
        </IconButton>
        <IconButton label="Close chat" onClick={onClose}>
          <X size={16} />
        </IconButton>
      </header>
      <div className="chat-items" role="log" aria-label="Conversation" {...follow}>
        {items.length === 0 && <p className="card-empty">Ask for something: "take off with uav_1", "what do you see?"</p>}
        {turns.map(({ user, calls, folded, shown }, index) => {
          const running = busy && index === turns.length - 1;
          // Calls that all failed are on show already: a line would open on nothing.
          const worked = calls.length > 0 && (running || folded.length > 0 || calls.some((call) => call.result?.images.length));
          return (
            <Fragment key={index}>
              {user && row(user)}
              {worked && (
                <Worked calls={calls} running={running}>
                  {folded.map(row)}
                </Worked>
              )}
              {shown.map(row)}
            </Fragment>
          );
        })}
      </div>
      {asked && present && <ChangeCard to={asked} from={present} onAnswer={answerChange} />}
      <div className="chat-bar">
        <p className="chat-note" role="status">
          {note}
        </p>
        {/* The value is the server's: the mode changes only once it says so. */}
        <select className="chat-mode" aria-label="Approval mode" value={mode} disabled={!connected || busy} onChange={(event) => send({ type: "mode", name: event.target.value as ChatMode })}>
          {MODES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <form className="chat-compose" data-working={working || undefined} onSubmit={submit}>
        <textarea aria-label="Message" placeholder="Ask the drones to do something" rows={2} value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={onKeyDown} />
        <button type="submit" className="btn btn-primary chat-send" aria-label="Send" title="Send" disabled={!canSend}>
          <SendHorizontal size={16} />
        </button>
      </form>
    </aside>
  );
}
