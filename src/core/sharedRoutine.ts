import { routineCompetence, stripRoutineComment } from "./buildRoutineScript";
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
  /** The skill level, 1 to 5, the movement, the club spins and the camera view, each only when it is not the usual one. */
  skill?: number;
  movement?: string;
  spins?: string;
  view?: string;
  /** Only links in the first format carried a name. */
  name?: string;
};

/** A link names its location only when it is not this one. */
const USUAL_LOCATION = "lawn";
const USUAL_SKILL = 4;
const MOVEMENTS = ["adjust", "stroll"];
const SPINS = ["0", "1", "2", "3"];
const VIEWS = ["back", "side", "three-quarter", "orbit", "orbit-2", "first-person", "drone", "wide"];
/**
 * Which set of defaults a link was made with, for what it leaves out. When a default that a link
 * relies on changes (a pattern's tempo, say), raise this and keep the old value for older links.
 * A link with no version is a 1. Not the app's version, which counts commits and so differs
 * between copies of the project.
 */
const LINK_VERSION = 1;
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

/** Whether the script chooses any camera itself. */
function namesACamera(script: string): boolean {
  return script.split("\n").some(line => /\bcam(?:era)?\b/i.test(stripRoutineComment(line)));
}

/** The settings a routine takes from the sidebar, leaving out what it sets itself or never uses. */
function settingsInLink({ script, prop, skill, movement, spins, view }: SharedRoutine): string {
  const usesClubs = () => splitRoutineActs(script, prop ?? "club").some(act => act.prop === "club");
  return (skill !== undefined && skill !== USUAL_SKILL && routineCompetence(script) === undefined ? `&skill=${skill}` : "")
    + (movement && MOVEMENTS.includes(movement) ? `&movement=${movement}` : "")
    + (spins && SPINS.includes(spins) && usesClubs() ? `&spins=${spins}` : "")
    + (view && VIEWS.includes(view) && !namesACamera(script) ? `&view=${view}` : "");
}

/** A built-in routine's name in a short link, `?routine=7-club-world-tour`. */
export function routineLinkName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function sharedRoutineHash(routine: SharedRoutine): string {
  const { script, prop, location } = routine;
  return `#r=${script.split("\n").map(encodeLine).join("~")}`
    + (prop && !namesItsProp(script) ? `&prop=${prop}` : "")
    + (location !== USUAL_LOCATION ? `&location=${encodeURIComponent(location)}` : "")
    + settingsInLink(routine)
    + `&v=${LINK_VERSION}`;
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
    const skill = parts.get("skill") ?? "", movement = parts.get("movement") ?? "", spins = parts.get("spins") ?? "", view = parts.get("view") ?? "";
    return {
      script: data.script,
      ...(data.prop === "ball" || data.prop === "club" || data.prop === "ring" ? { prop: data.prop } : {}),
      location: typeof data.location === "string" ? data.location : USUAL_LOCATION,
      ...(/^[1-5]$/.test(skill) ? { skill: Number(skill) } : {}),
      ...(MOVEMENTS.includes(movement) ? { movement } : {}),
      ...(SPINS.includes(spins) ? { spins } : {}),
      ...(VIEWS.includes(view) ? { view } : {}),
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
