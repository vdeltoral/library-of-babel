/*
  Addresses in the library, and the questions about what is written there.
*/

import { BOOKS, PAGES } from "../../src/constants";
import { request } from "./engine";
import { ROOMS_PER_FLOOR } from "./layout";
import { publicRoom, resolveRoom } from "./links";

export type Shelfmark = { wall: number; shelf: number; book: number };

export type Goal = Shelfmark & {
  page: number;
  mark?: { start: number; length: number };
};

/** A room that others are counted from. */
export type Origin = {
  /** `@id`, or nothing for rooms counted from the start of the library. */
  anchor: string | null;
  /** How many digits its number has, and the first and last of them. */
  length: number;
  head: string;
  tail: bigint;
  goal?: Goal;
};

export type Room = { origin: Origin; offset: bigint };

const DIGITS = 12;
const WRAP = 32n ** BigInt(DIGITS);
/*
  The library is a ring: the room before room 1 is the last one. Its number has
  so many digits, and starts and ends with these.
*/
const LAST_LENGTH = 1311999;
const LAST_HEAD = "1j6cpj6c";
const LAST_TAIL = "cpj6cpj6cpj6";

const parse32 = (text: string) =>
  [...text].reduce((n, digit) => n * 32n + BigInt(parseInt(digit, 32)), 0n);

const mod = (a: bigint, n: bigint) => ((a % n) + n) % n;

export const START: Origin = { anchor: null, length: 0, head: "", tail: 0n };

/** What a room's furniture and books are drawn from. */
export const seedOf = ({ origin, offset }: Room): bigint =>
  origin.anchor === null && offset <= 0n
    ? mod(parse32(LAST_TAIL) + offset, WRAP)
    : mod(origin.tail + offset, WRAP);

export const addressOf = ({ origin, offset }: Room): string => {
  if (origin.anchor === null) return offset.toString(32);
  if (offset === 0n) return origin.anchor;
  return `${origin.anchor}${offset > 0n ? "+" : ""}${offset}`;
};

/** The room's number, or its ends when it is too long to write out. */
export const nameOf = (room: Room): string => {
  const { origin, offset } = room;
  if (origin.anchor === null && offset > 0n) {
    const digits = offset.toString(32);
    return digits.length > 16
      ? `${digits.slice(0, 5)}…${digits.slice(-5)}`
      : digits;
  }
  const head = origin.anchor === null ? LAST_HEAD : origin.head;
  return `${head.slice(0, 5)}…${tailOf(room, 5)}`;
};

export const titleOf = ({ wall, shelf, book }: Shelfmark) =>
  `Wall ${wall}, Shelf ${shelf}, Book ${book}`;

/** The last digits of a room's number, which differ between neighbours. */
export const tailOf = (room: Room, digits: number): string => {
  const { origin, offset } = room;
  if (origin.anchor === null && offset > 0n)
    return offset.toString(32).slice(-digits);
  return seedOf(room).toString(32).padStart(DIGITS, "0").slice(-digits);
};

/** About how many digits the number of a room has, and how it starts. */
const size = ({ origin, offset }: Room): [number, string] => {
  if (origin.anchor !== null) return [origin.length, origin.head];
  if (offset <= 0n) return [LAST_LENGTH, LAST_HEAD];
  const digits = offset.toString(32);
  return [digits.length, digits.slice(0, 8)];
};

export type Distance = {
  up: boolean;
  /** Rooms along the row and floors, where they can be counted. */
  steps?: { columns: number; floors: number };
  /** The number of rooms in between: exactly, or how many digits it has. */
  rooms?: bigint;
  digits: number;
};

/** The way from one room to another. */
export function between(from: Room, to: Room): Distance {
  if (from.origin.anchor === to.origin.anchor) {
    const rooms = to.offset - from.offset;
    const half = ROOMS_PER_FLOOR / 2n;
    const floors = (rooms + (rooms < 0n ? -half : half)) / ROOMS_PER_FLOOR;
    return {
      up: rooms > 0n,
      steps: {
        columns: Number(rooms - floors * ROOMS_PER_FLOOR),
        floors: Number(floors),
      },
      rooms: rooms < 0n ? -rooms : rooms,
      digits: 0,
    };
  }
  const [a, headA] = size(from);
  const [b, headB] = size(to);
  return {
    up: a === b ? headB > headA : b > a,
    digits: Math.floor(Math.max(a, b) * Math.log10(32)),
  };
}

export const roomAt = (room: Room, column: number, floor: number): Room => ({
  origin: room.origin,
  offset: room.offset + BigInt(column) + ROOMS_PER_FLOOR * BigInt(floor),
});

export const randomNearbyRoom = (): Room => ({
  origin: START,
  offset:
    crypto
      .getRandomValues(new Uint32Array(8))
      .reduce((n, word) => n * 32n + BigInt(word % 32), 0n) + 1n,
});

export type Place = {
  room: string;
  /** A wall without a particular book. */
  wall?: number;
  mark?: Shelfmark;
  page?: number;
};

export type Target = { wall: number } | Goal;

/** The search highlight belongs only to the original book in its own room. */
export function targetOf(
  room: Room,
  { wall, mark, page }: Place
): Target | undefined {
  if (!mark) return wall ? { wall } : undefined;
  const known = room.offset === 0n ? room.origin.goal : undefined;
  const isKnown =
    known?.wall === mark.wall &&
    known.shelf === mark.shelf &&
    known.book === mark.book;
  return { ...mark, page: page ?? 1, mark: isKnown ? known.mark : undefined };
}

export function formatPlace({ room, wall, mark, page }: Place): string {
  if (mark)
    return [room, mark.wall, mark.shelf, mark.book, page ?? 1].join(".");
  return wall === undefined ? room : [room, wall].join(".");
}

export const urlOf = (place: Place): string | null => {
  const room = publicRoom(place.room);
  return room ? "/at/" + formatPlace({ ...place, room }) : null;
};

function fromLink(text: string): Place | null {
  try {
    return parsePlace(
      decodeURIComponent(text).toLowerCase().replace(/\/$/, "")
    );
  } catch {
    return null; // incomplete percent escape
  }
}

export const placeOf = ({ pathname, hash }: Location): Place | null =>
  fromLink(pathname.startsWith("/at/") ? pathname.slice(4) : hash.slice(1));

export function parsePlace(text: string): Place | null {
  const match =
    /^(@(?:[0-9a-f]{32}|[0-9a-v]{12}|~[a-z0-9_]+)(?:[+-]\d{1,18})?|-?[0-9a-v]{1,64})(?:\.([1-4])(?:\.([1-5])\.(\d{1,2})(?:\.(\d{1,3}))?)?)?$/.exec(
      text
    );
  if (!match) return null;
  const [, room, wall, shelf, book, page] = match;
  if (!wall) return { room };
  if (!shelf) return { room, wall: +wall };
  const mark = { wall: +wall, shelf: +shelf, book: +book };
  const p = +(page ?? 1);
  if (mark.book < 1 || mark.book > BOOKS || p < 1 || p > PAGES) return null;
  return { room, mark, page: p };
}

/** What someone types or pastes as the name of a room, or a link to one. */
export const placeNamed = (text: string): Place | null => {
  let name = text.trim();
  const link = /\/(?:at\/|#)([^/?#]+)\/?(?:[?#].*)?$/.exec(name);
  if (link) return fromLink(link[1]);
  name = name.toLowerCase().replace(/^room\b|\s/g, "");
  // rooms are numbered from 1
  if (/^(-|0+$)/.test(name)) return null;
  return parsePlace(name);
};

type Described = {
  room: string;
  length: number;
  head: string;
  tail: string;
  goal?: Goal;
};

const origins = new Map<string, Origin>();

const remember = ({ room, length, head, tail, goal }: Described): Room => {
  const origin = { anchor: room, length, head, tail: parse32(tail), goal };
  origins.set(room, origin);
  return { origin, offset: 0n };
};

/** Find a room by its address. */
export async function openRoom(address: string): Promise<Room> {
  if (!address.startsWith("@"))
    return {
      origin: START,
      offset: address.startsWith("-")
        ? -parse32(address.slice(1))
        : parse32(address),
    };
  const local = await resolveRoom(address);
  const [, anchor, steps] = /^(@[^+-]+)(.*)$/.exec(local) as string[];
  const offset = BigInt(steps || 0);
  const known = origins.get(anchor);
  const origin =
    known ??
    remember(await request<Described>(`room/${encodeURIComponent(anchor)}`))
      .origin;
  return { origin, offset };
}

export const SEARCH_MODES = ["empty", "emptybook", "chars", "words"] as const;
export type SearchMode = typeof SEARCH_MODES[number];

export const randomRoom = async () =>
  remember(await request<Described>("random", {}));

export const searchRoom = async (text: string, mode: SearchMode) =>
  remember(await request<Described>("search", { text, mode }));

const BLOCK = 10;

/** One book, read a few pages at a time. */
export class Volume {
  private readonly blocks = new Map<number, Promise<string[]>>();

  constructor(readonly room: Room, readonly mark: Shelfmark) {}

  async page(page: number): Promise<string> {
    const block = Math.floor((page - 1) / BLOCK);
    let pages = this.blocks.get(block);
    if (!pages) {
      const from = block * BLOCK + 1;
      const { wall, shelf, book } = this.mark;
      const path = [
        "book",
        encodeURIComponent(addressOf(this.room)),
        `${wall}.${shelf}.${book}`,
        `${from}-${Math.min(from + BLOCK - 1, PAGES)}`,
      ].join("/");
      pages = request<{ pages: string[] }>(path).then((data) => data.pages);
      this.blocks.set(block, pages);
      pages.catch(() => this.blocks.delete(block));
    }
    return (await pages)[(page - 1) % BLOCK];
  }

  /** Fetch ahead without reporting errors. */
  prepare(page: number): void {
    if (page >= 1 && page <= PAGES) this.page(page).catch(() => undefined);
  }
}
