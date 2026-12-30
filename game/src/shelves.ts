/*
  Where each of a room's 640 books stands. It depends only on the room, so a
  room looks the same on every visit.
*/

import { BOOKS, SHELVES, WALLS } from "../../src/constants";
import { CASE_WIDTH, PLINTH, SHELF_STEP } from "./layout";
import { between, Random, seeded } from "./random";

export const ROOM_BOOKS = WALLS * SHELVES * BOOKS;

/** Openings of the bookcase drawing, in metres from the middle of the wall. */
const BAY_INNER = 0.1;
const BAY_OUTER = CASE_WIDTH / 2 - 0.29;
const BAY_BOOKS = BOOKS / 2;
const PILE_WIDTH = 0.4;

export type Book = {
  /** Middle of the foot of the spine, from the middle of the wall. */
  t: number;
  y: number;
  width: number;
  height: number;
  depth: number;
  /** Rotation in the plane of the wall. A quarter turn is a book lying down. */
  roll: number;
  /** How far the spine stands back from the shelf's edge. */
  inset: number;
  spine: number;
  tint: number;
};

export type Box = { left: number; right: number; bottom: number; top: number };

export const shelfBottom = (shelf: number) =>
  PLINTH + (SHELVES - shelf) * SHELF_STEP;

export const bookIndex = (wall: number, shelf: number, book: number) =>
  ((wall - 1) * SHELVES + shelf - 1) * BOOKS + book - 1;

const newBook = (random: Random, spine: number): Book => ({
  t: 0,
  y: 0,
  width: between(random, 0.105, 0.155),
  height: between(random, 0.285, 0.372),
  depth: between(random, 0.2, 0.26),
  roll: between(random, -0.012, 0.012),
  inset: between(random, 0, 0.045),
  spine,
  tint: random(),
});

/** Fill one bay of one shelf, left to right. */
function fillBay(random: Random, left: number, right: number, y: number) {
  const books: Book[] = [];
  let last = -1;
  for (let i = 0; i < BAY_BOOKS; i++) {
    let spine = Math.floor(random() * 32);
    if (spine === last) spine = (spine + 7) % 32;
    last = spine;
    books.push(newBook(random, spine));
  }

  // now and then a few books lie in a pile, or one leans on its neighbour
  const piled = random() < 0.24 ? 3 + Math.floor(random() * 2) : 0;
  const pileAt = piled ? Math.floor(random() * (BAY_BOOKS - piled + 1)) : -9;
  const isPiled = (i: number) => i >= pileAt && i < pileAt + piled;
  const leaning =
    random() < 0.45 ? 2 + Math.floor(random() * (BAY_BOOKS - 4)) : -1;

  const spanOf = (i: number) =>
    books[i].width + (i === leaning ? 0.075 : 0.004);
  const standing = books.reduce(
    (sum, _, i) => sum + (isPiled(i) ? 0 : spanOf(i)),
    0
  );
  const scale = (right - left - (piled ? PILE_WIDTH : 0)) / standing;

  let t = left;
  let level = y;
  books.forEach((book, i) => {
    if (isPiled(i)) {
      book.width = Math.min(0.1, (SHELF_STEP - 0.06) / piled);
      book.height = between(random, 0.33, 0.385);
      book.roll += Math.PI / 2;
      // the foot of the spine is at the right end of a lying book
      book.t = t + PILE_WIDTH / 2 + book.height / 2;
      book.y = level + book.width / 2;
      level += book.width;
      if (i === pileAt + piled - 1) t += PILE_WIDTH;
      return;
    }

    const span = spanOf(i) * scale;
    book.width *= scale;
    book.t = t + book.width / 2;
    book.y = y;
    if (i === leaning) {
      book.roll = 0.17;
      book.height = Math.min(book.height, 0.34);
      book.t = t + span - book.width / 2;
    }
    t += span;
  });
  return books;
}

/** The upright rectangle around a spine. */
function boxAround({ t, y, width, height, roll }: Book): Box {
  const sin = Math.sin(roll);
  const cos = Math.cos(roll);
  const corners = [-width / 2, width / 2].flatMap((a) =>
    [0, height].map((b) => [t + a * cos - b * sin, y + a * sin + b * cos])
  );
  const ts = corners.map((corner) => corner[0]);
  const ys = corners.map((corner) => corner[1]);
  return {
    left: Math.min(...ts),
    right: Math.max(...ts),
    bottom: Math.min(...ys),
    top: Math.max(...ys),
  };
}

export type RoomBooks = { books: Book[]; boxes: Box[] };

/** All books of a room, in the order of `bookIndex`. */
export function layOutBooks(seed: bigint): RoomBooks {
  const random = seeded(seed, 1);
  const books: Book[] = [];
  for (let wall = 1; wall <= WALLS; wall++)
    for (let shelf = 1; shelf <= SHELVES; shelf++) {
      const y = shelfBottom(shelf);
      books.push(
        ...fillBay(random, -BAY_OUTER, -BAY_INNER, y),
        ...fillBay(random, BAY_INNER, BAY_OUTER, y)
      );
    }
  return { books, boxes: books.map(boxAround) };
}
