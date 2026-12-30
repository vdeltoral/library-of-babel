/* The game that goes on after the page is closed: the place, and what is gone. */

import { Place } from "./library";

const KEY = "babel.game";

export type Saved = { place: Place; lost: [string, number[]][] };

export function loadGame(): Saved | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return typeof saved?.place?.room === "string" && Array.isArray(saved.lost)
      ? saved
      : null;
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
