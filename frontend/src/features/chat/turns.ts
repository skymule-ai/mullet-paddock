import type { ChatItem } from "./chatStore";

export type ToolItem = Extract<ChatItem, { kind: "tool" }>;

/** An item with its place in the conversation, which stays its own while more arrive. */
export interface Placed {
  at: number;
  item: ChatItem;
}

/** What was asked and what came of it. */
export interface ChatTurn {
  user?: Placed;
  /** Every tool call, wherever it is drawn. */
  calls: ToolItem[];
  /** The work behind the answer, out of the way until asked for. */
  folded: Placed[];
  /** What the operator has to see: the answer, and whatever failed, stopped or waits for them. */
  shown: Placed[];
}

function toTurn(entries: Placed[]): ChatTurn {
  const user = entries[0].item.kind === "user" ? entries[0] : undefined;
  const rest = user ? entries.slice(1) : entries;
  const calls = rest.flatMap(({ item }) => (item.kind === "tool" ? [item] : []));
  // Text before this is the model saying what it will do; text after it is the answer.
  const lastStep = Math.max(...rest.map(({ item }, index) => (item.kind === "tool" || item.kind === "approval" ? index : -1)));

  function folds({ item }: Placed, index: number): boolean {
    // Without a call there is no line to fold under.
    if (calls.length === 0) return false;
    switch (item.kind) {
      case "tool":
        return !item.result || item.result.ok;
      case "approval":
        return item.approved !== undefined;
      case "auto":
        return true;
      case "text":
        return index < lastStep;
      default:
        return false;
    }
  }

  return { user, calls, folded: rest.filter(folds), shown: rest.filter((entry, index) => !folds(entry, index)) };
}

/** A turn runs from one message of the operator to the next; what came before the first is one too. */
export function groupTurns(items: ChatItem[]): ChatTurn[] {
  const turns: Placed[][] = [];
  items.forEach((item, at) => {
    if (item.kind === "user" || turns.length === 0) turns.push([]);
    turns[turns.length - 1].push({ at, item });
  });
  return turns.map(toTurn);
}
