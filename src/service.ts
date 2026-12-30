/*
  The questions that the game asks. The server answers them over HTTP, and the
  site without a server answers them in the browser.
*/

import { BOOKS, BOOK_LENGTH, PAGES, SHELVES, WALLS } from "./constants";
import {
  formatRoom,
  Library,
  LibraryError,
  normaliseText,
  parseRoom,
  SearchMode,
  SEARCH_MODES,
  Shelfmark,
} from "./library";

const MAX_PAGES = 10;

const parseShelfmark = (text: string): Shelfmark => {
  const [wall, shelf, book] = /^(\d)\.(\d)\.(\d\d?)$/.test(text)
    ? text.split(".").map(Number)
    : [];
  if (
    !(wall >= 1 && wall <= WALLS) ||
    !(shelf >= 1 && shelf <= SHELVES) ||
    !(book >= 1 && book <= BOOKS)
  )
    throw new LibraryError("Invalid book", 400);
  return { wall, shelf, book };
};

const parsePages = (text: string): [number, number] => {
  const [from, to] = /^\d{1,3}-\d{1,3}$/.test(text)
    ? text.split("-").map(Number)
    : [];
  if (!(from >= 1 && to >= from && to <= PAGES && to - from < MAX_PAGES))
    throw new LibraryError("Invalid pages", 400);
  return [from, to];
};

export class Service {
  constructor(private readonly library: Library) {}

  private async describe(id: string) {
    const { digits, goal } = await this.library.anchor(id);
    return {
      room: `@${id}`,
      length: digits.length,
      head: digits.slice(0, 8),
      tail: digits.slice(-12),
      goal,
    };
  }

  async room(address: string) {
    const { anchor } = parseRoom(address);
    if (anchor === null) throw new LibraryError("Invalid room", 400);
    return this.describe(anchor);
  }

  async book(address: string, mark: string, range: string) {
    const room = parseRoom(address);
    const shelfmark = parseShelfmark(mark);
    const [from, to] = parsePages(range);
    return {
      room: formatRoom(room),
      ...shelfmark,
      from,
      pages: await this.library.pages(room, shelfmark, from, to),
    };
  }

  async number(address: string) {
    return { number: await this.library.roomNumber(parseRoom(address)) };
  }

  async random() {
    return this.describe((await this.library.random()).id);
  }

  async search(body: unknown) {
    const { text, mode } = (body ?? {}) as { text?: unknown; mode?: unknown };
    if (typeof text !== "string" || !SEARCH_MODES.includes(mode as SearchMode))
      throw new LibraryError("Invalid search", 400);

    const clean = normaliseText(text);
    if (!clean.trim()) throw new LibraryError("Text required", 400);
    if (clean.length > BOOK_LENGTH)
      throw new LibraryError("Text is longer than a book", 400);

    return this.describe(
      (await this.library.search(clean, mode as SearchMode)).id
    );
  }
}
