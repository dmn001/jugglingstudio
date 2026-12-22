import type { ThrowEvent } from "./types";

/** Marks the throws that go up two at a time, crossing at the same height: both of (6x,6x), say. */
export function markCrossingPairs(eventsByBall: ReadonlyMap<number, ThrowEvent[]>): void {
  const crossing = new Map<string, ThrowEvent>();
  for (const events of eventsByBall.values()) for (const event of events) {
    if (!event.synchronous || !event.cross || event.hold || event.value < 3) continue;
    const key = `${event.beat}:${event.value}`;
    const other = crossing.get(key);
    if (other && other.sourceHand !== event.sourceHand) other.crossingPair = event.crossingPair = true;
    crossing.set(key, event);
  }
  for (const events of eventsByBall.values()) {
    for (let index = 0; index < events.length - 1; index++) {
      events[index].nextCrossingPair = events[index + 1].crossingPair === true;
    }
  }
}
