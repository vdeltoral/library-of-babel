/*
  Addresses in the library, and the server that knows what is written there.
*/

import { PAGES } from "../../src/constants";
import { ROOMS_PER_FLOOR } from "./layout";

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
const LAST_LENGTH = 1311999;
/** The room before the first one ends in these digits. */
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
  if (origin.anchor === null) return offset.toString(32);
  const tail = seedOf(room).toString(32).padStart(DIGITS, "0");
  return `${origin.head.slice(0, 5)}…${tail.slice(-5)}`;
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
  if (offset <= 0n) return [LAST_LENGTH, "1j6cpj6c"];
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

export type Place = { room: string; mark?: Shelfmark; page?: number };

export const formatPlace = ({ room, mark, page }: Place) =>
  mark ? [room, mark.wall, mark.shelf, mark.book, page ?? 1].join(".") : room;

export function parsePlace(text: string): Place | null {
  const match =
    /^(@[0-9a-v]{12}(?:[+-]\d{1,18})?|-?[0-9a-v]{1,12})(?:\.([1-4])\.([1-5])\.(\d{1,2})(?:\.(\d{1,3}))?)?$/.exec(
      text
    );
  if (!match) return null;
  const [, room, wall, shelf, book, page] = match;
  if (!wall) return { room };
  const mark = { wall: +wall, shelf: +shelf, book: +book };
  const p = +(page ?? 1);
  if (mark.book < 1 || mark.book > 32 || p < 1 || p > PAGES) return null;
  return { room, mark, page: p };
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("No internet connection");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw new Error(data?.error ?? "No response from server");
  return data as T;
}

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
  const anchor = address.slice(0, 13);
  const offset = BigInt(address.slice(13) || 0);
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
