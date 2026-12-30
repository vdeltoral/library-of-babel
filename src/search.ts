// @ts-ignore
import { words } from "popular-english-words";
import { ALPHA, CHARS, LINES, PAGES } from "./constants";

// Precompute for fast membership checks
const allowed = new Set(ALPHA);

/** A source of numbers in [0, 1). A seeded one makes the same book every time. */
export type Random = () => number;

/** Where the searched text sits, counted in characters from the first page. */
export type Mark = { start: number; length: number };

export const getEmptyBookContent = (content: string) => {
  const lines = content.split("\n");

  let book = "";
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li] ?? "";
    let out = "";
    for (let i = 0; i < line.length + (CHARS - (line.length % CHARS)); i++) {
      const c = line[i] ?? " ";
      out += allowed.has(c) ? c : " ";
    }
    book += out;
  }

  book = book.slice(0, PAGES * LINES * CHARS);

  const bookArr = new Array(PAGES * LINES * CHARS).fill(" ");

  for (let i = 0; i < book.length; i++) {
    bookArr[i] = book[i];
  }

  return bookArr.join("");
};

const randAlphaChar = (random: Random) => ALPHA[(random() * ALPHA.length) | 0];

export const getEmptyPageBookContent = (
  content: string,
  random: Random = Math.random
) => {
  const randomPage = Math.floor(random() * PAGES);
  const startChar = randomPage * LINES * CHARS;

  const lines = content.split("\n");

  let page = "";
  for (let li = 0; li < LINES; li++) {
    const line = lines[li] ?? "";
    let out = "";
    for (let i = 0; i < line.length + (CHARS - (line.length % CHARS)); i++) {
      const c = line[i] ?? " ";
      out += allowed.has(c) ? c : " ";
    }
    page += out;
  }

  page = page.slice(0, LINES * CHARS);

  const bookArr = new Array(PAGES * LINES * CHARS);

  for (let i = 0; i < PAGES * LINES * CHARS; i++)
    bookArr[i] = randAlphaChar(random);

  for (let i = 0; i < page.length; i++) bookArr[startChar + i] = page[i];

  const book = bookArr.join("");

  return { book, page: randomPage + 1 };
};

const getRandomStart = (length: number, random: Random) =>
  Math.floor(random() * (PAGES * LINES * CHARS - length + 1));

export const getRandomCharsBookContent = (
  content: string,
  random: Random = Math.random
): { book: string; mark: Mark } => {
  const text = content.replace(/[\r\n]/g, "");
  const start = getRandomStart(text.length, random);

  const bookArr = new Array(PAGES * LINES * CHARS);

  for (let i = 0; i < PAGES * LINES * CHARS; i++)
    bookArr[i] = randAlphaChar(random);

  for (let i = 0; i < text.length; i++) bookArr[start + i] = text[i];

  return { book: bookArr.join(""), mark: { start, length: text.length } };
};

const popularWords = (words.getMostPopular(5000) as string[]).filter((word) =>
  /^[a-z]+$/.test(word)
);
const longestWord = Math.max(...popularWords.map((word) => word.length));

/** Random words and spaces, exactly `length` characters. */
const getRandomWords = (length: number, random: Random): string => {
  const parts: string[] = [];
  let left = length;

  while (left > 0) {
    // every word fits until the very end, so only then is it worth filtering
    const viable =
      left > longestWord
        ? popularWords
        : popularWords.filter((word) => word.length < left);
    const word = viable[Math.floor(random() * viable.length)] ?? "";
    parts.push(word, " ");
    left -= word.length + 1;
  }

  return parts.join("");
};

export const getRandomWordsBookContent = (
  content: string,
  random: Random = Math.random
): { book: string; mark: Mark } => {
  const text = content.replace(/[\r\n]/g, "");
  const start = getRandomStart(text.length, random);
  const end = start + text.length;

  const book = [getRandomWords(start, random), text];
  if (end < PAGES * LINES * CHARS) {
    book.push(" ", getRandomWords(PAGES * LINES * CHARS - end - 1, random));
  }

  return { book: book.join(""), mark: { start, length: text.length } };
};
