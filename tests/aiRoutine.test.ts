import { describe, expect, it, vi } from "vitest";
import { requestCheckedRoutine } from "../src/core/aiRoutine";

const check = async (script: string): Promise<void> => {
  if (script.startsWith("bad")) throw new Error(`cannot read ${script}`);
};

/** An AI that gives these scripts in turn. */
const answers = (...scripts: string[]) => {
  let next = 0;
  return vi.fn(async (_previous?: string, _error?: string) => ({ script: scripts[next++] }));
};

describe("a routine asked of the AI", () => {
  it("takes a script that builds first time", async () => {
    const request = answers("good");
    expect(await requestCheckedRoutine(request, check, () => {})).toEqual({ result: { script: "good" } });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("goes back with the script and its error, and accepts the last repair when it builds", async () => {
    const request = answers("bad 1", "bad 2", "good");
    const onRepair = vi.fn();
    expect(await requestCheckedRoutine(request, check, onRepair)).toEqual({ result: { script: "good" } });
    expect(request.mock.calls).toEqual([[], ["bad 1", "cannot read bad 1"], ["bad 2", "cannot read bad 2"]]);
    expect(onRepair).toHaveBeenCalledTimes(2);
  });

  it("says what is wrong when the last repair does not build either", async () => {
    const request = answers("bad 1", "bad 2", "bad 3", "never asked for");
    expect(await requestCheckedRoutine(request, check, () => {}))
      .toEqual({ result: { script: "bad 3" }, problem: "cannot read bad 3" });
    expect(request).toHaveBeenCalledTimes(3);
  });
});
