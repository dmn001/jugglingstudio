import { describe, expect, it } from "vitest";
import { ROUTINES_STORAGE_KEY, RoutineStore, UNREADABLE_ROUTINES_KEY } from "../src/core/routineStore";

/** A stand-in for localStorage that can be told to refuse writes. */
class FakeStorage {
  readonly items = new Map<string, string>();
  full = false;
  getItem(key: string): string | null { return this.items.get(key) ?? null; }
  setItem(key: string, value: string): void {
    if (this.full) throw new Error("QuotaExceededError");
    this.items.set(key, value);
  }
  names(): string[] { return Object.keys(JSON.parse(this.items.get(ROUTINES_STORAGE_KEY) ?? "{}")).sort(); }
}

const set = (name: string, script = "3") => new Map([[name, script]]);

describe("saved routines", () => {
  it("stores a routine in the shape earlier versions read", () => {
    const storage = new FakeStorage();
    expect(new RoutineStore(() => storage).change(set("one", "start\n3"))).toBe(true);
    expect(JSON.parse(storage.items.get(ROUTINES_STORAGE_KEY)!)).toEqual({ one: { name: "one", script: "start\n3" } });
  });

  it("keeps what another tab saved since this one last read", () => {
    const storage = new FakeStorage();
    const first = new RoutineStore(() => storage), second = new RoutineStore(() => storage);
    first.refresh();
    second.refresh();
    second.change(set("theirs"));
    first.change(set("mine"));
    expect(storage.names()).toEqual(["mine", "theirs"]);
    second.change(new Map([["theirs", undefined]]));
    first.change(set("another"));
    expect(storage.names()).toEqual(["another", "mine"]);
  });

  it("reports a refused write, keeps the change on the page and stores it with the next one", () => {
    const storage = new FakeStorage();
    const store = new RoutineStore(() => storage);
    store.change(set("old"));
    storage.full = true;
    expect(store.change(new Map([["old", undefined], ["new", "4"]]))).toBe(false);
    store.refresh();
    expect(Object.keys(store.routines)).toEqual(["new"]);
    expect(store.hasUnsaved).toBe(true);
    expect(storage.names()).toEqual(["old"]);
    storage.full = false;
    expect(store.change(set("later"))).toBe(true);
    expect(store.hasUnsaved).toBe(false);
    expect(storage.names()).toEqual(["later", "new"]);
  });

  it("works for the length of the page when storage is blocked altogether", () => {
    const store = new RoutineStore(() => { throw new Error("SecurityError"); });
    store.refresh();
    expect(store.change(set("one"))).toBe(false);
    expect(store.change(set("two"))).toBe(false);
    expect(Object.keys(store.routines)).toEqual(["one", "two"]);
  });

  it.each(["{\"cut\": {\"na", "[1, 2]", "null"])("copies unreadable data (%s) aside before writing over it", raw => {
    const storage = new FakeStorage();
    storage.items.set(ROUTINES_STORAGE_KEY, raw);
    storage.items.set(UNREADABLE_ROUTINES_KEY, "an earlier copy");
    const store = new RoutineStore(() => storage);
    store.refresh();
    expect(store.damaged).toBe(true);
    expect(storage.items.get(ROUTINES_STORAGE_KEY)).toBe(raw);
    expect(store.change(set("one"))).toBe(true);
    expect(storage.items.get(UNREADABLE_ROUTINES_KEY)).toBe("an earlier copy");
    expect(storage.items.get(`${UNREADABLE_ROUTINES_KEY}.2`)).toBe(raw);
    expect(storage.names()).toEqual(["one"]);
  });

  it("keeps the good routines when only one entry is damaged", () => {
    const storage = new FakeStorage();
    const raw = JSON.stringify({ good: { name: "good", script: "3" }, bad: null });
    storage.items.set(ROUTINES_STORAGE_KEY, raw);
    const store = new RoutineStore(() => storage);
    store.change(set("one"));
    expect(storage.names()).toEqual(["good", "one"]);
    expect(storage.items.get(UNREADABLE_ROUTINES_KEY)).toBe(raw);
  });

  it("leaves unreadable data in place when it cannot be copied aside", () => {
    const storage = new FakeStorage();
    storage.items.set(ROUTINES_STORAGE_KEY, "{broken");
    storage.full = true;
    expect(new RoutineStore(() => storage).change(set("one"))).toBe(false);
    expect(storage.items.get(ROUTINES_STORAGE_KEY)).toBe("{broken");
  });
});
