import assert from "node:assert/strict";
import nodeCrypto from "node:crypto";
import { before, test } from "node:test";
import { sha256 } from "@noble/hashes/sha2";
import { shake256 } from "@noble/hashes/sha3";
import { init, GMPFunctions } from "gmp-wasm";
import { generateContent, lookupContent } from "./babel";
import { BOOK_LENGTH, PAGE_LENGTH } from "./constants";
import {
  formatRoom,
  Goal,
  Library,
  normaliseText,
  parseRoom,
  SEARCH_MODES,
  seededRandom,
} from "./library";
import { initialiseNumbers } from "./numbers";
import { getRandomWordsBookContent } from "./search";

type Numbers = Awaited<ReturnType<typeof initialiseNumbers>>;

let g: GMPFunctions;
let numbers: Numbers;
let values: Map<string, string>;
let library: Library;

const newLibrary = () =>
  new Library(g, numbers, {
    get: async (key) => values.get(key),
    put: async (key, value) => void values.set(key, value),
  });

/** The same page from the original generator. */
const reference = async (digits: string, rest: string) =>
  (await generateContent(g, `${digits}.${rest}`, numbers.C, numbers.N, false))
    .content;

/** The room number `steps` rooms after `digits`. */
const walk = (digits: string, steps: number) => {
  const x = g.mpz_t();
  g.mpz_init(x);
  g.mpz_set_string(x, digits, 32);
  if (steps < 0) g.mpz_sub_ui(x, x, -steps);
  else g.mpz_add_ui(x, x, steps);
  const result = g.mpz_to_string(x, 32);
  g.mpz_clear(x);
  return result;
};

before(async () => {
  g = (await init()).binding;
  numbers = await initialiseNumbers(g);
  values = new Map();
  library = newLibrary();
});

test("addresses survive a round trip", () => {
  for (const address of [
    "1",
    "0",
    "-1",
    "vvvvvvvvvvvv",
    "@0123456789ab",
    "@0123456789ab+12",
    "@0123456789ab-1024",
    "@~r0123456789abcdef",
    "@~s0123456789abcdef2hello_world2+7",
  ])
    assert.equal(formatRoom(parseRoom(address)), address);

  for (const address of [
    "",
    "w",
    "--1",
    "@short",
    "@0123456789ab+",
    "1+1",
    "@~x1",
  ])
    assert.throws(() => parseRoom(address), { status: 400 });
});

test("counted rooms hold the books of the original generator", async () => {
  for (const [room, wall, shelf, book, page] of [
    ["1", 1, 1, 1, 1],
    ["1", 4, 5, 32, 410],
    ["abc123", 2, 3, 4, 5],
    ["vvvvvvvvvvvv", 3, 2, 17, 205],
  ] as const) {
    const pages = await library.pages(
      parseRoom(room),
      { wall, shelf, book },
      page,
      page
    );
    assert.deepEqual(pages, [
      await reference(room, `${wall}.${shelf}.${book}.${page}`),
    ]);
  }
});

test("the room before the first is the last one", async () => {
  // floor(32^BOOK_LENGTH / 640), the largest room the original accepts
  const x = g.mpz_t();
  g.mpz_init(x);
  g.mpz_set_ui(x, 32);
  g.mpz_pow_ui(x, x, BOOK_LENGTH);
  g.mpz_tdiv_q_ui(x, x, 640);
  const last = g.mpz_to_string(x, 32);
  g.mpz_clear(x);

  // the game knows the ends of this number: LAST_... in game/src/library.ts
  assert.equal(last.length, 1311999);
  assert.match(last, /^1j6cpj6c.*cpj6cpj6cpj6$/);

  const shelfmark = { wall: 4, shelf: 5, book: 32 };
  assert.deepEqual(await library.pages(parseRoom("0"), shelfmark, 7, 7), [
    await reference(last, "4.5.32.7"),
  ]);
  assert.deepEqual(await library.pages(parseRoom("-1"), shelfmark, 7, 7), [
    await reference(walk(last, -1), "4.5.32.7"),
  ]);
});

test("a full number leads the original to the same room", async () => {
  const { id, digits } = await library.random();
  for (const [address, number] of [
    ["1a", "1a"],
    [`@${id}`, digits],
    [`@${id}+77`, walk(digits, 77)],
    [`@${id}-1024`, walk(digits, -1024)],
  ])
    assert.equal(await library.roomNumber(parseRoom(address)), number);

  const shelfmark = { wall: 1, shelf: 5, book: 1 };
  for (const address of ["0", "-100"]) {
    const room = parseRoom(address);
    assert.deepEqual(await library.pages(room, shelfmark, 125, 125), [
      await reference(await library.roomNumber(room), "1.5.1.125"),
    ]);
  }
});

test("rooms around a random room match, and the address is permanent", async () => {
  const { id, digits, goal } = await library.random();
  const { wall, shelf, book, page } = goal as Goal;

  for (const steps of [0, 3, -1024]) {
    const room = { anchor: id, offset: BigInt(steps) };
    const [text] = await newLibrary().pages(
      room,
      { wall, shelf, book },
      page,
      page
    );
    assert.equal(
      text,
      await reference(walk(digits, steps), `${wall}.${shelf}.${book}.${page}`)
    );
  }
});

test("a search leads to a book with the text, every time", async () => {
  const text = "the detailed history of the future";

  for (const mode of SEARCH_MODES) {
    const { id, goal } = await library.search(text, mode);
    const { page, mark, ...shelfmark } = goal as Goal;
    const room = { anchor: id, offset: 0n };

    const [first, again] = [
      await library.pages(room, shelfmark, page, Math.min(410, page + 1)),
      await newLibrary().pages(room, shelfmark, page, Math.min(410, page + 1)),
    ];
    assert.deepEqual(first, again, mode);

    const start = mark ? mark.start - (page - 1) * PAGE_LENGTH : 0;
    assert.ok(start >= 0 && start < PAGE_LENGTH, mode);
    assert.equal(first.join("").slice(start, start + text.length), text, mode);
  }
});

test("a found room is where the original lookup says it is", async () => {
  const text = "a search".padEnd(BOOK_LENGTH, " ");
  const { digits, goal } = await library.search("a search", "emptybook");
  const { wall, shelf, book } = goal as Goal;
  assert.equal(
    [digits, wall, shelf, book, 1].join("."),
    await lookupContent(g, text, numbers.I, numbers.N, 1)
  );
});

test("unknown rooms are not found", async () => {
  await assert.rejects(library.anchor("000000000000"), { status: 404 });
});

test("text is reduced to the 32 characters", () => {
  assert.equal(
    normaliseText("Ça va? “Yes” — 100%;\r\n\tok_"),
    "ca va? yes - ,\n ok"
  );
});

test("a book of words is exactly as long as a book", () => {
  for (const text of ["x", "word ".repeat(5000), "y".repeat(BOOK_LENGTH)]) {
    const { book, mark } = getRandomWordsBookContent(text, seededRandom(text));
    assert.equal(book.length, BOOK_LENGTH);
    assert.equal(book.slice(mark.start, mark.start + mark.length), text);
    assert.match(book, /^[a-z ]+$/);
  }
});

test("hashes are the same as the ones that made the stored rooms", () => {
  const { createHash } = nodeCrypto;
  const seed = "0f".repeat(16);
  const bytes = createHash("sha256").update(seed).digest();
  const again = sha256(seed);
  assert.deepEqual([...again], [...bytes]);
  const long = createHash("shake256", { outputLength: 4096 })
    .update(seed)
    .digest();
  assert.deepEqual([...shake256(seed, { dkLen: 4096 })], [...long]);
});

test("without a store, an address spells out its room", async () => {
  const alone = () => new Library(g, numbers, null);
  const text = "well, is it - or not?\nyes!";
  const made = [await alone().random()];
  for (const mode of SEARCH_MODES) made.push(await alone().search(text, mode));

  for (const { id, digits, goal } of made) {
    const found = await alone().anchor(id);
    assert.equal(found.digits, digits);
    assert.deepEqual(found.goal, goal);
    assert.equal(formatRoom(parseRoom(`@${id}-3`)), `@${id}-3`);
  }

  const { id, goal } = made[1];
  const { page, ...mark } = goal as Goal;
  const [shown] = await alone().pages(parseRoom(`@${id}`), mark, page, page);
  assert.equal(shown.slice(0, 21), "well, is it - or not?");
  assert.equal(shown.slice(80, 84), "yes!");
});
