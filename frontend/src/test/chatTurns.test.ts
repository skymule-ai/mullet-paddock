import { describe, expect, it } from "vitest";

import type { ChatItem } from "../features/chat/chatStore";
import { groupTurns } from "../features/chat/turns";

describe("groupTurns", () => {
  it("starts a turn at each message of the operator, and one for what came before", () => {
    const call: ChatItem = { kind: "tool", id: "t1", name: "list_drones", args: "{}" };
    const turns = groupTurns([{ kind: "text", text: "hello" }, { kind: "user", text: "check" }, { kind: "text", text: "checking" }, call, { kind: "text", text: "done" }, { kind: "user", text: "thanks" }]);

    const places = turns.map(({ user, folded, shown }) => [user?.at, folded.map(({ at }) => at), shown.map(({ at }) => at)]);
    expect(places).toEqual([
      [undefined, [], [0]],
      [1, [2, 3], [4]],
      [5, [], []]
    ]);
  });
});
