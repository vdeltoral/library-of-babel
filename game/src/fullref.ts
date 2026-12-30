/* The whole number of a room, with a shelf, a book and a page, as plain text. */

import { request } from "./engine";
import { parsePlace } from "./library";

async function reference(): Promise<string> {
  const place = parsePlace(location.hash.slice(1));
  if (!place?.mark) return "No such book";
  const { number } = await request<{ number: string }>(
    `number/${encodeURIComponent(place.room)}`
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
