/** How many times the AI is asked to mend a script that does not build. */
const MAX_REPAIRS = 2;

/**
 * Asks the AI for a routine and checks that it builds, going back with the error when it does
 * not. The last answer is checked like the others: `problem` says what is still wrong with it,
 * and is undefined only for a script that builds.
 */
export async function requestCheckedRoutine<Result extends { script: string }>(
  request: (previousScript?: string, compilerError?: string) => Promise<Result>,
  check: (script: string) => Promise<void>,
  onRepair: () => void,
): Promise<{ result: Result; problem?: string }> {
  let result = await request();
  for (let repairs = 0; ; repairs += 1) {
    const problem = await routineProblem(check, result.script);
    if (problem === undefined) return { result };
    if (repairs === MAX_REPAIRS) return { result, problem };
    onRepair();
    result = await request(result.script, problem);
  }
}

/** Why a script does not build, or undefined when it does. */
export async function routineProblem(check: (script: string) => Promise<void>, script: string): Promise<string | undefined> {
  try {
    await check(script);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
