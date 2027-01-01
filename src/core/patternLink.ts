import type { ImportedEntry } from "../simulation/importedMotion";
import { routineLinkName } from "./sharedRoutine";

/** The collection whose patterns are the app's own, not Juggling Lab's. */
export const OWN_COLLECTION = "Dave's Remastered Collection";

/** One of the app's own patterns by name, as `herding-cats`, or undefined for anybody else's. */
function ownLinkName({ name, collection }: ImportedEntry): string | undefined {
  // An apostrophe goes without leaving a gap: "cats-cradle", not "cat-s-cradle". A warning in brackets is no part of the name, nor is an accent.
  return collection === OWN_COLLECTION ? routineLinkName(name.replace(/ \(may lag .*\)$/, "").replace(/['’]/g, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")) || undefined : undefined;
}

/** What a catalogue pattern's link calls it, `?jlab=herding-cats`: its name if it is one of the app's own, or else its id. */
export function patternLinkName(entry: ImportedEntry): string {
  return ownLinkName(entry) ?? entry.id;
}

/** The pattern a link means. An id always works too, so links made before patterns went by name still open. */
export function patternFromLink(link: string, entries: readonly ImportedEntry[]): ImportedEntry | undefined {
  return entries.find(({ id }) => id === link) ?? entries.find(entry => ownLinkName(entry) === link.toLowerCase());
}
