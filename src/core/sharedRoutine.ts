import { splitRoutineActs } from "./splitRoutineActs";

/**
 * A routine carried in a link as plain text, `#r=5_clubs~645_backcrosses`: an underscore is a
 * space and a tilde is a new line. It goes after the `#` so it stays in the browser and is
 * never sent to the server with the page request.
 */
export type SharedRoutine = {
  script: string;
  /** What the sidebar was set to, for a script that does not say for itself. */
  prop?: "ball" | "club" | "ring";
  location: string;
  /** Only links in the first format carried a name. */
  name?: string;
};

/** A link names its location only when it is not this one. */
const USUAL_LOCATION = "lawn";
/** Longer than any real routine; a link past this is not one of ours. */
const MAX_ENCODED_LENGTH = 100_000;

/** Percent-encodes what a link cannot hold, and what chat apps take for formatting or cut off its end. */
function encodeLine(line: string): string {
  return encodeURIComponent(line)
    .replace(/[!'()*_~]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%2C(?!$)/g, ",")
    .replace(/\.$/, "%2E")
    .replace(/%20/g, "_");
}

/** Whether the script plays with the same props whatever the sidebar is set to. */
function namesItsProp(script: string): boolean {
  const props = (usual: "ball" | "club") => splitRoutineActs(script, usual).map(act => act.prop).join();
  return props("ball") === props("club");
}

export function sharedRoutineHash({ script, prop, location }: SharedRoutine): string {
  return `#r=${script.split("\n").map(encodeLine).join("~")}`
    + (prop && !namesItsProp(script) ? `&prop=${prop}` : "")
    + (location !== USUAL_LOCATION ? `&location=${encodeURIComponent(location)}` : "");
}

/**
 * The routine in a page's hash: undefined when there is none, and "damaged" when there is one
 * that cannot be read. A plain-text link cut short at a whole word still reads, as a shorter routine.
 */
export function readSharedRoutine(hash: string): SharedRoutine | "damaged" | undefined {
  const parts = new Map(hash.replace(/^#/, "").split("&").map(part => {
    const at = part.indexOf("=");
    return at < 0 ? [part, ""] : [part.slice(0, at), part.slice(at + 1)];
  }));
  const first = parts.get("routine");
  const plain = parts.get("r");
  if (plain === undefined && first === undefined) return undefined;
  if (hash.length > MAX_ENCODED_LENGTH) return "damaged";
  try {
    const data = plain === undefined ? readFirstFormat(first!) : {
      // Some editors put a backslash before an underscore or a tilde.
      script: plain.replace(/(?:\\|%5C)(?=[_~])/gi, "").split("~")
        .map(line => decodeURIComponent(line.replace(/_/g, " "))).join("\n"),
      prop: parts.get("prop"),
      location: parts.get("location"),
    };
    if (typeof data.script !== "string" || data.script.trim().length === 0) return "damaged";
    return {
      script: data.script,
      ...(data.prop === "ball" || data.prop === "club" || data.prop === "ring" ? { prop: data.prop } : {}),
      location: typeof data.location === "string" ? data.location : USUAL_LOCATION,
      ...("name" in data && typeof data.name === "string" && data.name ? { name: data.name.slice(0, 200) } : {}),
    };
  } catch {
    return "damaged";
  }
}

/** Links were first made as `#routine=` and base64url JSON, and those still open. */
function readFirstFormat(encoded: string): Partial<Record<keyof SharedRoutine, unknown>> {
  const binary = atob(encoded.replace(/-/g, "+").replace(/_/g, "/"));
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, char => char.charCodeAt(0))));
}
