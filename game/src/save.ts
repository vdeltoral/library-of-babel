/* The game that goes on after the page is closed: the place, and what is gone. */

import { formatPlace, parsePlace, Place } from "./library";

const KEY = "babel.game";

export type Saved = { place: Place; lost: [string, number[]][] };

export function preference(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function savePreference(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The setting still applies until the tab closes.
  }
}

export function loadGame(): Saved | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (typeof saved?.place?.room !== "string") return null;
    const place = parsePlace(formatPlace(saved.place));
    if (!place || !Array.isArray(saved.lost)) return null;
    const lost = saved.lost.filter(
      (entry: unknown) =>
        Array.isArray(entry) &&
        typeof entry[0] === "string" &&
        Array.isArray(entry[1])
    );
    return { place, lost };
  } catch {
    return null;
  }
}

export function saveGame(place: Place, lost: Map<string, Set<number>>): void {
  const saved: Saved = {
    place,
    lost: [...lost].map(([room, books]) => [room, [...books]]),
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // no space left, or not allowed
  }
}
