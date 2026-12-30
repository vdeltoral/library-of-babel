/* The English words on a page. */

/** The list also has abbreviations. These are its words of two letters. */
const SHORT =
  "ad ah am an as at be by do go ha he hi if in is it me my no of oh ok on or " +
  "ox pa so to up us we";

let list: Promise<Set<string>> | null = null;
let longest = 0;

export function loadWords(): Promise<Set<string>> {
  list ??= import("../../src/public/words.txt?raw").then(
    ({ default: text }) => {
      const words = text
        .split("\n")
        .map((word) => word.trim())
        .filter((word) => word.length > 2)
        .concat(SHORT.split(" "));
      longest = Math.max(...words.map((word) => word.length));
      return new Set(words);
    },
    () => {
      list = null;
      throw new Error("No internet connection");
    }
  );
  return list;
}

export type Range = { start: number; end: number };

/**
 * As on the text pages, words of four letters or more count wherever they are,
 * and shorter ones only between spaces. Of words that overlap, the longest wins.
 */
export function findWords(text: string, words: Set<string>): Range[] {
  const isSpace = (i: number) =>
    i < 0 || i >= text.length || text[i] === " " || text[i] === "\n";
  const found: Range[] = [];
  for (let start = 0; start < text.length; start++)
    for (let n = 2; n <= longest && start + n <= text.length; n++) {
      const end = start + n;
      if (n < 4 && !(isSpace(start - 1) && isSpace(end))) continue;
      if (words.has(text.slice(start, end))) found.push({ start, end });
    }
  found.sort((a, b) => b.end - b.start - (a.end - a.start));

  const taken = new Uint8Array(text.length);
  return found
    .filter(({ start, end }) => {
      if (taken.subarray(start, end).includes(1)) return false;
      taken.fill(1, start, end);
      return true;
    })
    .sort((a, b) => a.start - b.start);
}
