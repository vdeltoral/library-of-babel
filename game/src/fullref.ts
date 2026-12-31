/* The whole number of a room, with a shelf, a book and a page, as plain text. */

import { request } from "./engine";
import { parsePlace } from "./library";
import { resolveRoom } from "./links";
import { loadGame } from "./save";

async function reference(): Promise<string> {
  const place = parsePlace(location.hash.slice(1));
  if (!place?.mark) return "No such book";
  const room = await resolveRoom(place.room, loadGame()?.place.room);
  const { number } = await request<{ number: string }>(
    `number/${encodeURIComponent(room)}`
  );
  const { wall, shelf, book } = place.mark;
  return [number, wall, shelf, book, place.page].join(".");
}

const text = document.querySelector("pre") as HTMLElement;
reference().then(
  (whole) => (text.textContent = whole),
  (e: Error) => (text.textContent = e.message)
);
addEventListener("hashchange", () => location.reload());
