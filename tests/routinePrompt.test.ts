import { describe, expect, it } from "vitest";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { splitRoutineActs } from "../src/core/splitRoutineActs";
import { buildCopyableAiPrompt, buildRoutineMessages, extractRoutineScript } from "../src/core/routinePrompt";

describe("routinePrompt", () => {
  it("extracts raw script lines from markdown code fences and strips start/stop", () => {
    const raw = "Here is your routine:\n```text\nstart\nclub\n5\n5 backcrosses\n360\nstop\n```\nHope you like it!";
    expect(extractRoutineScript(raw)).toBe("club\n5\n5 backcrosses\n360");
  });

  it("normalizes CRLF and strips blank lines and start/stop from plain output", () => {
    const raw = "start\r\n\r\nball\r\n  3  \r\n531\r\nstop\r\n";
    expect(extractRoutineScript(raw)).toBe("ball\n3\n531");
  });

  it("builds a repair turn when a previous script and compiler error are supplied", () => {
    const messages = buildRoutineMessages("5 clubs with backcrosses", "club\n5 backcrsses", "Unknown word");
    expect(messages).toHaveLength(4);
    expect(messages[2].role).toBe("assistant");
    expect(messages[3].content).toContain("Unknown word");
  });

  it("includes the spec and user request in the copyable AI prompt", () => {
    const prompt = buildCopyableAiPrompt("7 balls in the gym with a 360");
    expect(prompt).toContain("VALID SYNTAX");
    expect(prompt).toContain("7 balls in the gym with a 360");
    // Below a separator, after the last example, so it is not read as one more.
    expect(prompt.indexOf("7 balls in the gym with a 360")).toBeGreaterThan(prompt.indexOf("====="));
    expect(prompt.indexOf("=====")).toBeGreaterThan(prompt.lastIndexOf("Request:"));
  });

  it("leaves the request to the next message when the box is empty, rather than inventing one", () => {
    const prompt = buildCopyableAiPrompt("  ");
    expect(prompt).toContain("follows in my next message");
    expect(prompt).not.toContain("MY REQUEST");
  });

  it("describes camera lines, and every example in it compiles", () => {
    const prompt = buildCopyableAiPrompt("");
    expect(prompt).toContain("camera side smooth");
    const examples = [...prompt.matchAll(/Output:\n([\s\S]*?)(?=\n\nRequest:|\n\n=====)/g)].map(match => match[1]);
    expect(examples.length).toBeGreaterThan(3);
    // Each act on its own, as the app compiles them: a change of object count starts a new act.
    for (const example of examples) {
      for (const act of splitRoutineActs(example, "club")) expect(() => buildRoutineScript(act.script)).not.toThrow();
    }
  });
});
