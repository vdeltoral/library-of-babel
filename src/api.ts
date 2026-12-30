import Router from "@koa/router";
import { Context } from "koa";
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

// a page is a fact, not a record: it can be kept for good
const keep = (ctx: Context) => {
  ctx.remove("ETag");
  ctx.set("Cache-Control", "public, max-age=31536000, immutable");
};

export function apiRouter(library: Library): Router {
  const router = new Router({ prefix: "/api" });

  router.use(async (ctx, next) => {
    ctx.remove("ETag");
    ctx.set("Cache-Control", "no-store");
    try {
      await next();
    } catch (e) {
      if (!(e instanceof LibraryError)) console.error(e);
      ctx.status = e instanceof LibraryError ? e.status : 500;
      ctx.body = {
        error: e instanceof LibraryError ? e.message : "Server error",
      };
    }
  });

  const describe = async (id: string) => {
    const { digits, goal } = await library.anchor(id);
    return {
      room: `@${id}`,
      length: digits.length,
      head: digits.slice(0, 8),
      tail: digits.slice(-12),
      goal,
    };
  };

  router.get("/room/:id", async (ctx) => {
    const { anchor } = parseRoom(ctx.params.id);
    if (anchor === null) throw new LibraryError("Invalid room", 400);
    ctx.body = await describe(anchor);
    keep(ctx);
  });

  router.get("/book/:room/:shelfmark/:pages", async (ctx) => {
    const room = parseRoom(ctx.params.room);
    const shelfmark = parseShelfmark(ctx.params.shelfmark);
    const [from, to] = parsePages(ctx.params.pages);

    ctx.body = {
      room: formatRoom(room),
      ...shelfmark,
      from,
      pages: await library.pages(room, shelfmark, from, to),
    };
    keep(ctx);
  });

  router.post("/random", async (ctx) => {
    ctx.body = await describe((await library.random()).id);
  });

  router.post("/search", async (ctx) => {
    const { text, mode } = (ctx.request.body ?? {}) as {
      text?: unknown;
      mode?: unknown;
    };
    if (typeof text !== "string" || !SEARCH_MODES.includes(mode as SearchMode))
      throw new LibraryError("Invalid search", 400);

    const clean = normaliseText(text);
    if (!clean.trim()) throw new LibraryError("Text required", 400);
    if (clean.length > BOOK_LENGTH)
      throw new LibraryError("Text is longer than a book", 400);

    ctx.body = await describe(
      (
        await library.search(clean, mode as SearchMode)
      ).id
    );
  });

  return router;
}
