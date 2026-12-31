// Tool calls of mullet-duetto's agent said in words, for the rows of the conversation.

const isName = (value: unknown): value is string => typeof value === "string" && value !== "";

/** Nothing for a tool this page does not know, or arguments that are not as expected. */
function inWords(name: string, { drone, drones, target, heading_deg, object_id }: Record<string, unknown>): string | undefined {
  const on = (verb: string, who: unknown) => (isName(who) ? `${verb} · ${who}` : undefined);
  const all = Array.isArray(drones) && drones.every(isName) ? drones.join(", ") : undefined;
  switch (name) {
    case "list_drones":
      return "Check the drones";
    case "list_objects":
      return "List the objects";
    case "check_object":
      return on("Check", object_id);
    case "survey_area":
      return on("Sweep the place", all);
    case "propose_plan":
      return "Propose a plan";
    case "look":
      return on("Look", drone);
    case "takeoff":
      return on("Take off", all);
    case "land":
      return on("Land", all);
    case "return_and_land":
      return on("Return and land", all);
    case "hold":
      return on("Hold", all);
    case "turn":
      return typeof heading_deg === "number" ? on(`Turn to ${heading_deg}°`, drone) : undefined;
    case "goto":
      if (isName(target)) return on(`Fly to ${target}`, drone);
      if (Array.isArray(target) && target.length === 2 && target.every((each) => typeof each === "number")) {
        return on(`Fly to east ${target[0]}, north ${target[1]}`, drone);
      }
  }
}

/**
 * A short title for a tool call.
 *
 * @param args - The arguments as the model wrote them: JSON, or not.
 * @returns The tool's own name when the call cannot be said in words.
 */
export function toolTitle(name: string, args: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(args);
  } catch {
    return name;
  }
  const words = parsed && typeof parsed === "object" ? inWords(name, parsed as Record<string, unknown>) : undefined;
  return words ?? name;
}
