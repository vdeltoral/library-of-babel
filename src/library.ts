/*
  Rooms, addresses and pages for the walkable library.

  babel.ts answers for one book at a time and multiplies two 6.5 million bit
  numbers to do so. Someone walking around opens many books in a few rooms, and
  neighbouring books differ by a constant: book n+1 is book n plus C. So a room
  is reached from an anchor whose value is computed once, and everything near it
  costs one addition.
*/

import { sha256 as hash256 } from "@noble/hashes/sha2";
import { shake256 } from "@noble/hashes/sha3";
import { bytesToHex, randomBytes } from "@noble/hashes/utils";
import { GMPFunctions, mpz_ptr } from "gmp-wasm";
import { digitsToText, reduce, textToDigits } from "./babel";
import {
  ALPHA,
  BOOKS,
  BOOK_LENGTH,
  PAGES,
  PAGE_LENGTH,
  SHELVES,
  WALLS,
} from "./constants";
import {
  getEmptyBookContent,
  getEmptyPageBookContent,
  getRandomCharsBookContent,
  getRandomWordsBookContent,
  Random,
} from "./search";

const ROOM_BOOKS = WALLS * SHELVES * BOOKS;

/*
  32^BOOK_LENGTH is not a multiple of 640. The library is cyclic, so the room
  before the first one is the last full room, and the 256 books that do not fill
  a room are passed over (255, because there are 32^BOOK_LENGTH - 1 books).
*/
const LAST_ROOM_GAP = 255n;

const ID_LENGTH = 12;
const ANCHOR_CACHE = 24;
const BOOK_CACHE = 24;

export const SEARCH_MODES = ["empty", "emptybook", "chars", "words"] as const;
export type SearchMode = typeof SEARCH_MODES[number];

/** How to find an anchor's room again. The number itself takes 1.3 MB. */
type Recipe =
  | { v: 1; kind: "random"; seed: string }
  | { v: 1; kind: "search"; seed: string; mode: SearchMode; text: string };

/**
 * A room, as the number of rooms walked from an anchor. Without an anchor it is
 * counted from the start of the library: 1 is the first room, 0 the last.
 */
export type Room = { anchor: string | null; offset: bigint };

export type Shelfmark = { wall: number; shelf: number; book: number };

/** The book an anchor was made for. */
export type Goal = Shelfmark & {
  page: number;
  mark?: { start: number; length: number };
};

type Anchor = {
  id: string;
  hash: string;
  digits: string;
  /** Value of the last book before the room. */
  base: mpz_ptr | null;
  goal?: Goal;
};

/*
  An anchor that needs no store: its id spells out the recipe. A seed has 16
  digits. A search adds its mode and its text, where digits stand for the
  characters that mean something else in an address.
*/
const SPELLED = /^~(?:r([0-9a-v]{16})|s([0-9a-v]{16})([0-3])([a-z_0-5]+))$/;
const SIGNS = "\n,.!?-";

const spell = (recipe: Recipe): string =>
  recipe.kind === "random"
    ? `~r${recipe.seed}`
    : `~s${recipe.seed}${SEARCH_MODES.indexOf(recipe.mode)}${recipe.text
        .replace(/ /g, "_")
        .replace(/[^a-z_]/g, (sign) => `${SIGNS.indexOf(sign)}`)}`;

const unspell = (id: string): Recipe | null => {
  const match = SPELLED.exec(id);
  if (!match) return null;
  const [, random, seed, mode, text] = match;
  if (random) return { v: 1, kind: "random", seed: random };
  return {
    v: 1,
    kind: "search",
    seed,
    mode: SEARCH_MODES[Number(mode)],
    text: text.replace(/_/g, " ").replace(/\d/g, (digit) => SIGNS[+digit]),
  };
};

export interface Store {
  get(key: string): Promise<string | undefined>;
  put(key: string, value: string): Promise<void>;
}

export class LibraryError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const sha256 = (text: string) => bytesToHex(hash256(text));

const view = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const shortId = (hash: string) =>
  BigInt(`0x${hash.slice(0, 15)}`)
    .toString(32)
    .padStart(ID_LENGTH, "0");

const newSeed = () =>
  [...randomBytes(16)].map((byte) => (byte % 32).toString(32)).join("");

/** sfc32, seeded with a hash so that similar seeds share nothing. */
export function seededRandom(seed: string): Random {
  const words = view(hash256(seed));
  let a = words.getUint32(0, true);
  let b = words.getUint32(4, true);
  let c = words.getUint32(8, true);
  let d = words.getUint32(12, true);

  return () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

/** Keep what the 32 characters can express. */
export function normaliseText(text: string): string {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\r\n?/g, "\n")
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/[;:]/g, ",")
    .replace(/\t/g, " ")
    .replace(/[^a-z.,!?\- \n]/g, "");
}

export function parseRoom(address: string): Room {
  const near = /^@([0-9a-v]{12}|~[a-z0-9_]+)([+-][0-9]{1,18})?$/.exec(address);
  if (near && (near[1].length === ID_LENGTH || SPELLED.test(near[1])))
    return { anchor: near[1], offset: BigInt(near[2] ?? 0) };

  const counted = /^(-?)([0-9a-v]{1,64})$/.exec(address);
  if (counted) {
    let offset = 0n;
    for (const digit of counted[2])
      offset = offset * 32n + BigInt(parseInt(digit, 32));
    return { anchor: null, offset: counted[1] ? -offset : offset };
  }

  throw new LibraryError("Invalid room", 400);
}

export function formatRoom({ anchor, offset }: Room): string {
  if (anchor === null) return offset.toString(32);
  if (offset === 0n) return `@${anchor}`;
  return `@${anchor}${offset > 0n ? "+" : ""}${offset}`;
}

export class Library {
  private readonly anchors = new Map<string, Anchor>();
  private readonly books = new Map<string, string>();

  constructor(
    private readonly g: GMPFunctions,
    private readonly numbers: { N: mpz_ptr; C: mpz_ptr; I: mpz_ptr },
    /** Without a store, every address spells out its recipe. */
    private readonly store: Store | null
  ) {}

  /** Pages `from` to `to` of a book, both included. */
  async pages(
    room: Room,
    mark: Shelfmark,
    from: number,
    to: number
  ): Promise<string[]> {
    const digits = await this.bookDigits(room, mark);
    const pages: string[] = [];
    for (let page = from; page <= to; page++) {
      const start = (page - 1) * PAGE_LENGTH;
      pages.push(digitsToText(digits.slice(start, start + PAGE_LENGTH)));
    }
    return pages;
  }

  async random(): Promise<Anchor> {
    return this.create({
      v: 1,
      kind: "random",
      seed: newSeed(),
    });
  }

  async search(text: string, mode: SearchMode): Promise<Anchor> {
    return this.create({
      v: 1,
      kind: "search",
      seed: newSeed(),
      mode,
      text,
    });
  }

  async anchor(id: string): Promise<Anchor> {
    const cached = this.anchors.get(id);
    if (cached) {
      this.anchors.delete(id);
      this.anchors.set(id, cached);
      return cached;
    }

    const recipe = unspell(id);
    if (recipe) {
      const spelled = this.build(JSON.stringify(recipe));
      return this.remember({ ...spelled, id });
    }

    const hash = await this.store?.get(`~${id}`);
    const value = hash && (await this.store?.get(`@${hash}`));
    if (!hash || !value) throw new LibraryError("Room not found", 404);

    const anchor = this.build(value);
    if (anchor.hash !== hash) throw new LibraryError("Room not found", 404);
    return this.remember(anchor);
  }

  /** Give a room of the text pages, known by its hash, a short address. */
  async adopt(hash: string): Promise<string> {
    const value = await this.store?.get(`@${hash}`);
    if (!value) throw new LibraryError("Room not found", 404);
    if (/^[0-9a-v]{1,64}$/.test(value)) return value;

    const id = shortId(hash);
    await this.store?.put(`~${id}`, hash);
    return `@${id}`;
  }

  /** The full number of a stored room, which is a number or a recipe. */
  roomDigits(value: string): string {
    if (!value.startsWith("{")) return value;
    const anchor = this.build(value);
    this.release(anchor);
    return anchor.digits;
  }

  /** The full number of a room, as the text pages count them. */
  async roomNumber({ anchor, offset }: Room): Promise<string> {
    const { g } = this;
    const from = anchor === null ? null : (await this.anchor(anchor)).digits;
    if (from === null && offset > 0n) return offset.toString(32);

    const room = this.number(from ?? undefined);
    if (from === null) g.mpz_tdiv_q_ui(room, this.numbers.N, ROOM_BOOKS);
    const steps = this.number((offset < 0n ? -offset : offset).toString(32));
    if (offset < 0n) g.mpz_sub(room, room, steps);
    else g.mpz_add(room, room, steps);
    const digits = g.mpz_to_string(room, 32);
    this.free(room);
    this.free(steps);
    return digits;
  }

  private async create(recipe: Recipe): Promise<Anchor> {
    const value = JSON.stringify(recipe);
    const anchor = this.build(value);
    if (!this.store) return this.remember({ ...anchor, id: spell(recipe) });
    await this.store.put(`@${anchor.hash}`, value);
    await this.store.put(`~${anchor.id}`, anchor.hash);
    return this.remember(anchor);
  }

  private remember(anchor: Anchor): Anchor {
    // two questions at the same time can build the same anchor
    const twin = this.anchors.get(anchor.id);
    if (twin && twin !== anchor) this.release(twin);
    this.anchors.set(anchor.id, anchor);
    if (this.anchors.size > ANCHOR_CACHE) {
      const [id, oldest] = this.anchors.entries().next().value as [
        string,
        Anchor
      ];
      this.anchors.delete(id);
      this.release(oldest);
    }
    return anchor;
  }

  /** Give the memory of an anchor back. Its base can be built again. */
  private release(anchor: Anchor): void {
    if (anchor.base !== null) this.free(anchor.base);
    anchor.base = null;
  }

  private build(value: string): Anchor {
    if (!value.startsWith("{")) return this.named(value, null);

    const recipe = JSON.parse(value) as Recipe;
    return recipe.kind === "random"
      ? this.buildRandom(recipe.seed)
      : this.buildSearch(recipe);
  }

  private buildRandom(seed: string): Anchor {
    const { g } = this;
    const bits = BOOK_LENGTH * Math.log2(ALPHA.length);
    const bytes = shake256(seed, { dkLen: bits / 8 + 4 });

    const position = this.number(bytesToHex(bytes.subarray(0, bits / 8)), 16);
    reduce(g, position, this.numbers.N);

    const page = (view(bytes).getUint32(bits / 8, true) % PAGES) + 1;
    const { digits, shelfmark } = this.split(position);
    this.free(position);

    return this.named(digits, null, { ...shelfmark, page });
  }

  private buildSearch({
    mode,
    seed,
    text,
  }: Extract<Recipe, { kind: "search" }>): Anchor {
    const { g } = this;
    const { C, I, N } = this.numbers;
    const random = seededRandom(seed);

    let book: string;
    let page = 1;
    let mark: Goal["mark"];
    if (mode === "empty") {
      ({ book, page } = getEmptyPageBookContent(text, random));
    } else if (mode === "emptybook") {
      book = getEmptyBookContent(text);
    } else {
      ({ book, mark } =
        mode === "chars"
          ? getRandomCharsBookContent(text, random)
          : getRandomWordsBookContent(text, random));
      page = Math.floor(mark.start / PAGE_LENGTH) + 1;
    }

    const value = this.number(textToDigits(book), 32);
    const position = this.number();
    g.mpz_mul(position, value, I);
    reduce(g, position, N);
    // positions count from 1, and position N has the value 0
    if (g.mpz_sgn(position) === 0) g.mpz_set(position, N);
    g.mpz_sub_ui(position, position, 1);
    const { digits, shelfmark, index } = this.split(position);
    this.free(position);

    const step = this.number();
    g.mpz_mul_ui(step, C, index);
    reduce(g, step, N);
    g.mpz_sub(value, value, step);
    if (g.mpz_sgn(value) < 0) g.mpz_add(value, value, N);
    this.free(step);

    return this.named(digits, value, { ...shelfmark, page, mark });
  }

  /** Room number and shelfmark of a book counted from 0. Consumes `position`. */
  private split(position: mpz_ptr): {
    digits: string;
    shelfmark: Shelfmark;
    index: number;
  } {
    const { g } = this;
    const index = g.mpz_tdiv_q_ui(position, position, ROOM_BOOKS);
    g.mpz_add_ui(position, position, 1);

    return {
      digits: g.mpz_to_string(position, 32),
      shelfmark: {
        wall: Math.floor(index / (SHELVES * BOOKS)) + 1,
        shelf: (Math.floor(index / BOOKS) % SHELVES) + 1,
        book: (index % BOOKS) + 1,
      },
      index: index + 1,
    };
  }

  private named(digits: string, base: mpz_ptr | null, goal?: Goal): Anchor {
    const hash = sha256(digits);
    return { id: shortId(hash), hash, digits, base, goal };
  }

  private async bookDigits(room: Room, mark: Shelfmark): Promise<string> {
    const key = `${formatRoom(room)}.${mark.wall}.${mark.shelf}.${mark.book}`;
    const cached = this.books.get(key);
    if (cached) {
      this.books.delete(key);
      this.books.set(key, cached);
      return cached;
    }

    const anchor = room.anchor === null ? null : await this.anchor(room.anchor);

    const index =
      (mark.wall - 1) * SHELVES * BOOKS + (mark.shelf - 1) * BOOKS + mark.book;
    const rooms = anchor ? room.offset : room.offset - 1n;
    let steps = rooms * BigInt(ROOM_BOOKS) + BigInt(index);
    if (!anchor && room.offset <= 0n) steps -= LAST_ROOM_GAP;

    const digits = this.valueNear(anchor && this.baseOf(anchor), steps);
    this.books.set(key, digits);
    if (this.books.size > BOOK_CACHE)
      this.books.delete(this.books.keys().next().value as string);
    return digits;
  }

  /** Digits of the book `steps` books after the one whose value is `base`. */
  private valueNear(base: mpz_ptr | null, steps: bigint): string {
    const { g } = this;
    const { C, N } = this.numbers;

    const size = steps < 0n ? -steps : steps;
    const value = this.number(size.toString(32), 32);
    g.mpz_mul(value, value, C);
    reduce(g, value, N);
    if (steps < 0n) g.mpz_neg(value, value);
    if (base !== null) g.mpz_add(value, value, base);
    if (g.mpz_sgn(value) < 0) g.mpz_add(value, value, N);
    reduce(g, value, N);

    const digits = g.mpz_to_string(value, 32).padStart(BOOK_LENGTH, "0");
    this.free(value);
    return digits;
  }

  private baseOf(anchor: Anchor): mpz_ptr {
    if (anchor.base === null) {
      const { g } = this;
      const base = this.number(anchor.digits, 32);
      g.mpz_sub_ui(base, base, 1);
      g.mpz_mul_ui(base, base, ROOM_BOOKS);
      g.mpz_mul(base, base, this.numbers.C);
      reduce(g, base, this.numbers.N);
      anchor.base = base;
    }
    return anchor.base;
  }

  private number(digits?: string, base = 32): mpz_ptr {
    const x = this.g.mpz_t();
    this.g.mpz_init(x);
    if (digits !== undefined) this.g.mpz_set_string(x, digits, base);
    return x;
  }

  private free(x: mpz_ptr): void {
    this.g.mpz_clear(x);
    this.g.mpz_t_free(x);
  }
}
