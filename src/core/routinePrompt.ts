/**
 * Shared prompt specification and output parser for AI-generated juggling routines.
 * Kept concise so both Cloudflare Workers AI and external LLMs produce valid scripts
 * that pass `buildRoutineScript` on the first try.
 */

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export const ROUTINE_SYSTEM_PROMPT = `You generate juggling routine scripts for Juggling Studio.
Output ONLY the raw routine script (one command per line). Do NOT include markdown code fences, explanations, bullet points, or commentary.

VALID SYNTAX (one command per line):
- Do NOT write "start" or "stop" lines (they are implied automatically).
- Prop setting (on its own line, applies to the whole routine; default to club if unspecified): club | ball | ring
- Competence setting (optional, 0-100): competence 100 | jc 100
- Location setting (on its own line, applies from the next line onward):
  lawn | park | squash court | gym | conference room | beach | rooftop | studio
- Pattern line: <siteswap> [style] [spin] [xN]
  * NEVER prefix a siteswap with the object count! Write "744" (NOT "5 744"), write "(6x,4)*" (NOT "5 (6x,4)*").
  * VERIFIED SITESWAPS BY OBJECT COUNT (all patterns in one routine MUST come from the SAME object count):
    - 3 objects: 3, 423, 441, 531, 522, 51, 414, 450, 612, (4x,2)*, (4,2x)*
    - 4 objects: 4, 534, 633, 552, 642, 71, 7333, 714, 7531, 5551, 7441, (4,4), (4x,4x), (6,2)
    - 5 objects: 5, 645, 744, 753, 663, 771, 915, 8444, 97531, 91, 73, (6x,4)*, (6,4)
    - 6 objects: 6, 84, 93, 756, b97531, (6,6), (6x,6x)
    - 7 objects: 7, 95, 867, db97531, (8x,6)*
    - 8 objects: 8, (8,8)
    - 9 objects: 9
  * Named round patterns: <count> [prop] shower [left|right], <count> [prop] half shower [left|right] (e.g. 5 shower, 5 half shower left)
  * Look-only line (repeats current pattern): flats | singles | doubles | triples | quads | fives | backcrosses | overhead throws | mills mess | body throws | reverse body throws | normal throws
  * "normal" alone returns to the base cascade for the current object count.
- Styles (carry over to subsequent lines until changed; first line defaults to normal throws):
  normal throws | backcrosses | overhead throws | mills mess | body throws | reverse body throws
- Club spins (apply to that line only; next line resets to auto):
  flats | singles | doubles | triples | quads | fives | auto
- Per-throw overrides (optional, right after a siteswap in parentheses or after "with"):
  * Target a value (6s, 5s) or 1-based slot (#2) with any mix of style, spin, and path (normal, reverse, or column for throws back to the same hand):
    e.g. "645 (6s normal single, 5s backcross)" or "5551 (5s double, #2 backcross)"
- Turns (on their own line, NEVER the first line, only on async boundaries):
  180 | 360 | 720 | 3 up 360 | 5 up 360 | n-2 up 360 | 2 stage 720
  * A turn can optionally change location mid-spin: e.g. "360 gym" or "5 up 360 to beach"
- Repeats: append x2 .. x99 to any pattern, look, or turn line (e.g. "360 x3").
- Camera setting (on its own line, applies from the next line onward; the video export films from it):
  camera <name> | cam <name> | camera auto (back to the export's own camera choice)
  * Views: front | back | side | three-quarter | wide | orbit | orbit 2 | pov | drone
  * Angles: low front | high front | three-quarter left | three-quarter right | side left | side right | behind left | behind right
  * Add "smooth" to move the camera to the new angle instead of cutting: "camera side smooth"
- A pattern line can also end with a camera or a location after a comma, changing half way through that line,
  or on its Nth catch with @N (a line has 2 catches per object, e.g. 10 for 5 clubs):
  "5 backcrosses, camera side left", "5, beach @4", "5, beach @4, camera side smooth @8"
  * A turn line can end with a camera too ("360, camera orbit"); it changes mid-spin, so no @N on turns.

STRICT RULES:
1. You CAN switch object count or prop type between lines (e.g. "3 clubs" then "5 clubs" then "7 clubs", or "5 clubs" then "5 balls") — the app automatically collects and switches to the next act. Keep all patterns within each act at that act's object count.
2. A turn cannot be the first line of an act (always put a pattern before a turn).
3. Do NOT include "competence" / "jc" unless the user explicitly asks to change skill/competence (or for very high throws like 10+ objects where competence 100 helps).
4. Only include locations if the user mentions a location/venue, and cameras only if the user mentions a camera, view, angle or shot.
5. Match the user's request strictly: translate ONLY what the user asked for (fixing any obvious spelling typos like "backrosses" -> "backcrosses"). Do NOT add extra turns, patterns, locations, or spins unless the user asked for them or asked you to invent a routine.

EXAMPLES:
Request: "5 club backcrosses"
Output:
club
5 backcrosses

Request: "3 clubs, 5 clubs, 7 clubs"
Output:
3 clubs
5 clubs
7 clubs

Request: "7 balls in the gym, 360 to the beach, then 7531"
Output:
gym
ball
7
360 beach
7531

Request: "5 clubs from the front, then swing round to the side for backcrosses, end on a wide shot"
Output:
club
camera front
5
camera side smooth
5 backcrosses
camera wide
5`;

export function buildRoutineMessages(
  prompt: string,
  previousScript?: string,
  compilerError?: string,
): ChatMessage[] {
  const messages: ChatMessage[] = [
    { role: "system", content: ROUTINE_SYSTEM_PROMPT },
    { role: "user", content: prompt.trim() },
  ];
  if (previousScript && compilerError) {
    messages.push(
      { role: "assistant", content: previousScript.trim() },
      {
        role: "user",
        content: `That script failed to compile with this error:\n${compilerError}\n\nFix the script and output ONLY the corrected routine lines with no explanation.`,
      },
    );
  }
  return messages;
}

/** Sets the request apart from the spec and its examples, so it is not read as one more of them. */
const REQUEST_SEPARATOR = "=".repeat(40);

/**
 * Builds a paste-ready prompt for ChatGPT, Claude, or Gemini when using an external chat: the
 * spec, then the request typed in the box below a separator. With the box empty, the request is
 * left to the next message in that chat.
 */
export function buildCopyableAiPrompt(userRequest: string): string {
  const request = userRequest.trim();
  const ending = request.length > 0
    ? `MY REQUEST (not an example - write the routine for this):\n${request}`
    : "My routine request follows in my next message. Reply to it with only the routine script.";
  return `${ROUTINE_SYSTEM_PROMPT}\n\n${REQUEST_SEPARATOR}\n${ending}`;
}

/** Strips markdown code fences and any accidental prose wrapper around the generated script. */
export function extractRoutineScript(raw: string): string {
  const normalized = raw.replace(/\r\n?/g, "\n").trim();
  const fenced = /```(?:[a-zA-Z0-9_-]*)\n([\s\S]*?)```/.exec(normalized);
  const body = (fenced ? fenced[1] : normalized).trim();
  const lines = body
    .split("\n")
    .map(line => line.trim())
    .filter(line => {
      if (line.length === 0 || line.startsWith("```") || line.startsWith("#")) return false;
      const lower = line.toLowerCase();
      return lower !== "start" && lower !== "stop";
    });
  return lines.join("\n");
}
