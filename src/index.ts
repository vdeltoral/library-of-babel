import Koa, { Request } from "koa";
import Router from "@koa/router";
import Pug from "koa-pug";
import serve from "koa-static";
import bodyParser from "koa-bodyparser";
// @ts-ignore
import formidable from "koa2-formidable";
import dotenv from "dotenv";
import path from "path";
import fs from "fs";
import compress from "koa-compress";
import { constants as zlib } from "zlib";
import { init as gmp_init } from "gmp-wasm";
import { createHash } from "crypto";
import {
  WALLS,
  SHELVES,
  BOOKS,
  BOOK_LENGTH,
  PAGES,
  CHARS,
  PAGE_LENGTH,
} from "./constants";
import { generateContent } from "./babel";
import {
  Goal,
  Library,
  normaliseText,
  SearchMode,
  SEARCH_MODES,
} from "./library";
import { apiRouter } from "./api";
import { initialiseNumbers } from "./numbers";
import { generatePdf } from "./pdf";
import { countObjects, getKeyValue, putKeyValue } from "./store";

dotenv.config();

const etag = process.env.NF_DEPLOYMENT_SHA
  ? `W/"${process.env.NF_DEPLOYMENT_SHA}"`
  : undefined;

const GAME_DIR = path.resolve("dist/game");

type FormidableRequest = Request & {
  files: {
    [key: string]: {
      path: string;
    };
  };
};

/** Rooms are numbers in base 32. Nothing else may be stored as one. */
const ROOM = /^[0-9a-v]+$/;

const checkBounds = (
  wall: number,
  shelf: number,
  book: number,
  page: number
) => {
  if (isNaN(wall) || isNaN(shelf) || isNaN(book) || isNaN(page))
    throw new Error("Wall, book, shelf, page must all be integers");

  if (wall < 1 || wall > WALLS)
    throw new Error(`Wall must be between 1 and ${WALLS}. Got: ${wall}`);
  if (shelf < 1 || shelf > SHELVES)
    throw new Error(`Shelf must be between 1 and ${SHELVES}. Got: ${shelf}`);
  if (book < 1 || book > BOOKS)
    throw new Error(`Book must be between 1 and ${BOOKS}. Got: ${book}`);
  if (page < 1 || page > PAGES)
    throw new Error(`Page must be between 1 and ${PAGES}. Got: ${page}`);
};

/** Line and column of the searched text on its page, as `?highlight=` */
const formatHighlight = ({ page, mark }: Goal) => {
  if (!mark) return undefined;
  const start = mark.start - (page - 1) * PAGE_LENGTH;
  const end = Math.min(start + mark.length, PAGE_LENGTH) - 1;
  return [
    Math.floor(start / CHARS),
    start % CHARS,
    Math.floor(end / CHARS),
    (end % CHARS) + 1,
  ].join(":");
};

(async () => {
  const { binding, calculate } = await gmp_init();
  const { N, C, I } = await initialiseNumbers(binding);
  const library = new Library(
    binding,
    { N, C, I },
    { get: getKeyValue, put: putKeyValue }
  );

  const app = new Koa();
  const staticRouter = new Router();
  const dynamicRouter = new Router();

  new Pug({
    viewPath: path.resolve(path.resolve(), "src/views"),
    app,
  });

  const getBookmark = async (
    roomOrHash: string
  ): Promise<{ hash: string; room: string | null }> => {
    if (roomOrHash.startsWith("@")) {
      const value = await getKeyValue(roomOrHash);
      return {
        hash: roomOrHash,
        room: value ? library.roomDigits(value) : null,
      };
    }

    const room = roomOrHash.replace(/^0+(?=.)/, "");
    if (!ROOM.test(room) || room.length > BOOK_LENGTH)
      throw Object.assign(new Error("Invalid room"), {
        status: 400,
        expose: true,
      });
    const hash = "@" + createHash("sha256").update(room).digest("hex");

    if ((await getKeyValue(hash)) === undefined) {
      await putKeyValue(hash, room);
      await countBookmark();
    }

    return { hash, room };
  };

  const countBookmark = async () => {
    const count = Number((await getKeyValue("_bookmark_count")) ?? 0);
    await putKeyValue("_bookmark_count", `${count + 1}`);
  };

  app.use(async (ctx, next) => {
    ctx.set("Cache-Control", "public, max-age=300, must-revalidate");
    ctx.set("X-Content-Type-Options", "nosniff");
    if (etag) ctx.set("ETag", etag);
    await next();
  });

  app.use(async (ctx, next) => {
    if (
      etag &&
      ctx.request.header["if-none-match"] &&
      ctx.request.header["if-none-match"] === etag
    ) {
      ctx.status = 304;
      ctx.body = null;
      return;
    }

    await next();
  });

  app.use(
    compress({
      threshold: 1024,
      br: { params: { [zlib.BROTLI_PARAM_QUALITY]: 5 } },
    })
  );

  const hasGame = fs.existsSync(path.join(GAME_DIR, "index.html"));

  app.use(async (ctx, next) => {
    if (hasGame && (ctx.path === "/" || ctx.path.startsWith("/at/"))) {
      ctx.remove("ETag");
      ctx.set("Cache-Control", "no-cache");
      ctx.type = "html";
      ctx.body = await fs.promises.readFile(path.join(GAME_DIR, "index.html"));
      return;
    }
    await next();
  });

  app.use(
    serve(GAME_DIR, {
      index: false,
      setHeaders: (res, file) => {
        // the build puts a content hash in these names
        if (file.startsWith(path.join(GAME_DIR, "assets")))
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      },
    })
  );

  app.use(serve("src/public"));

  app.use(
    formidable({
      maxFiles: 1,
      maxFileSize: 5 * 1024 * 1024,
    })
  );

  app.use(
    bodyParser({
      jsonLimit: "3mb",
    })
  );

  app.use(async (ctx, next) => {
    await next();
    const rt = ctx.response.get("X-Response-Time");
    console.log(`${ctx.method} ${ctx.url} - ${rt}`);
  });

  app.use(async (ctx, next) => {
    const start = Date.now();
    await next();
    const ms = Date.now() - start;
    ctx.set("X-Response-Time", `${ms}ms`);
  });

  staticRouter.get(hasGame ? "/text" : ["/", "/text"], async (ctx) => {
    ctx.remove("ETag"); // commit-based etag here would mean bookmarkCount only updates on new deployment

    let bookmarkCount = Number((await getKeyValue("_bookmark_count")) ?? 0);

    if (!bookmarkCount) {
      bookmarkCount = await countObjects();
      await putKeyValue("_bookmark_count", `${bookmarkCount}`);
    }

    await ctx.render("index", { bookmarkCount });
  });

  // From a text page to the same book on its shelf
  staticRouter.get("/walk/:identifier", async (ctx) => {
    const [room, ...rest] = ctx.params.identifier.split(".");
    const { hash } = await getBookmark(room);
    ctx.redirect(
      `/at/${[await library.adopt(hash.slice(1)), ...rest].join(".")}`
    );
  });

  staticRouter.get("/about", async (ctx) => {
    await ctx.render("about");
  });

  staticRouter.get("/browse", async (ctx) => {
    await ctx.render("browse");
  });

  staticRouter.get("/search", async (ctx) => {
    await ctx.render("search");
  });

  staticRouter.get("/the-library-of-babel", async (ctx) => {
    await ctx.render("story");
  });

  staticRouter.get("/ref/:identifier", async (ctx) => {
    const { identifier } = ctx.params;
    const [roomOrUid, idWall, idShelf, idBook, idPage] = identifier.split(".");

    try {
      checkBounds(
        Number(idWall),
        Number(idShelf),
        Number(idBook),
        Number(idPage)
      );
    } catch (e: any) {
      ctx.status = 400;
      ctx.body = e.message;
      return;
    }

    try {
      const bookmark = await getBookmark(roomOrUid);
      if (!bookmark.room) {
        throw new Error("That bookmark does not exist");
      }

      if (bookmark.hash !== roomOrUid) {
        ctx.status = 302;
        ctx.redirect(
          `/ref/${[bookmark.hash, idWall, idShelf, idBook, idPage].join(".")}`
        );
        return;
      }

      const {
        content,
        roomShort,
        room,
        wall,
        shelf,
        book,
        page,
        prevIdentifier,
        nextIdentifier,
      } = await generateContent(
        binding,
        [bookmark.room, idWall, idShelf, idBook, idPage].join("."),
        C,
        N,
        false
      );

      const [prevRoom, ...prevRest] = prevIdentifier.split(".");
      const prevBookmark = await getBookmark(prevRoom);
      if (!prevBookmark) {
        throw new Error("Prev bookmark does not exist");
      }

      const [nextRoom, ...nextRest] = nextIdentifier.split(".");
      const nextBookmark = await getBookmark(nextRoom);
      if (!nextBookmark) {
        throw new Error("Next bookmark does not exist");
      }

      await ctx.render("page", {
        info: {
          identifier,
          uid: bookmark.hash,
          roomShort,
          room,
          wall,
          shelf,
          book,
          page,
        },
        lines: content.match(new RegExp(`.{${CHARS}}`, "g")),
        prevPage: [prevBookmark.hash, ...prevRest].join("."),
        nextPage: [nextBookmark.hash, ...nextRest].join("."),
      });
    } catch (e: any) {
      ctx.status = e.status ?? 500;
      ctx.body = e.message;
    }
  });

  staticRouter.get("/fullref/:identifier", async (ctx) => {
    const { identifier } = ctx.params;
    const [roomOrUid, idWall, idShelf, idBook, idPage] = identifier.split(".");

    try {
      checkBounds(
        Number(idWall),
        Number(idShelf),
        Number(idBook),
        Number(idPage)
      );
    } catch (e: any) {
      ctx.status = 400;
      ctx.body = e.message;
      return;
    }

    try {
      const bookmark = await getBookmark(roomOrUid);
      if (!bookmark) {
        throw new Error("That bookmark does not exist");
      }

      if (bookmark.hash !== roomOrUid) {
        ctx.status = 302;
        ctx.redirect(
          `/fullref/${[bookmark.hash, idWall, idShelf, idBook, idPage].join(
            "."
          )}`
        );
        return;
      }

      ctx.type = "text/plain";
      ctx.body = `${bookmark.room}.${idWall}.${idShelf}.${idBook}.${idPage}`;
    } catch (e: any) {
      ctx.status = e.status ?? 500;
      ctx.body = e.message;
    }
  });

  staticRouter.get("/pdf/:identifier", async (ctx) => {
    const { identifier } = ctx.params;
    const [roomOrUid, idWall, idShelf, idBook] = identifier.split(".");

    try {
      checkBounds(Number(idWall), Number(idShelf), Number(idBook), Number(1));
    } catch (e: any) {
      ctx.status = 400;
      ctx.body = e.message;
      return;
    }

    const bookmark = await getBookmark(roomOrUid);
    if (!bookmark) {
      throw new Error("That bookmark does not exist");
    }

    if (bookmark.hash !== roomOrUid) {
      ctx.status = 302;
      ctx.redirect(
        `/pdf/${[bookmark.hash, idWall, idShelf, idBook].join(".")}`
      );
      return;
    }

    try {
      const { content, roomShort, wall, shelf, book } = await generateContent(
        binding,
        [bookmark.room, idWall, idShelf, idBook].join("."),
        C,
        N,
        true
      );

      ctx.set("Content-Type", "application/pdf");
      ctx.body = await generatePdf(
        content,
        roomShort,
        bookmark.hash,
        wall,
        shelf,
        book
      );
    } catch (e: any) {
      ctx.status = e.status ?? 500;
      ctx.body = e.message;
    }
  });

  staticRouter.get("/bookmark/:identifier", async (ctx) => {
    const { identifier } = ctx.params;
    const [roomOrUid, idWall, idShelf, idBook, idPage] = identifier.split(".");

    try {
      checkBounds(
        Number(idWall),
        Number(idShelf),
        Number(idBook),
        Number(idPage)
      );
    } catch (e: any) {
      ctx.status = 400;
      ctx.body = e.message;
      return;
    }

    const bookmark = await getBookmark(roomOrUid);
    if (!bookmark.room) {
      throw new Error("That bookmark does not exist");
    }

    if (bookmark.hash !== roomOrUid) {
      ctx.status = 302;
      ctx.redirect(
        `/bookmark/${[bookmark.hash, idWall, idShelf, idBook, idPage].join(
          "."
        )}`
      );
      return;
    }

    try {
      /*
        | page | page | book | shelf | wall | room ... |
      */
      const buf = Buffer.from([
        Math.min(255, Number(idPage)),
        Math.max(0, Number(idPage) - 255),
        Number(idBook),
        Number(idShelf),
        Number(idWall),
      ]);

      let roomBuf = Buffer.alloc(0);

      // @ts-ignore
      calculate((g) => {
        roomBuf = Buffer.from(
          g.Integer(bookmark.room as string, 32).toBuffer()
        );
      });

      ctx.set(
        "Content-Disposition",
        `attachment; filename="${identifier}.babel"`
      );
      ctx.body = Buffer.concat([buf, roomBuf]);
    } catch (e: any) {
      ctx.status = e.status ?? 500;
      ctx.body = e.message;
    }
  });

  dynamicRouter.use(async (ctx, next) => {
    ctx.set("Cache-Control", "no-cache, no-store");
    await next();
  });

  dynamicRouter.post("/get-uid", async (ctx) => {
    const { identifier } = ctx.request.body as { identifier: string };
    const [roomOrUid, ...rest] = identifier.split(".");

    try {
      const bookmark = await getBookmark(roomOrUid);
      if (!bookmark) {
        throw new Error("That bookmark does not exist");
      }
      ctx.body = [bookmark.hash, ...rest].join(".");
    } catch (e: any) {
      ctx.status = e.status ?? 500;
      ctx.body = e.message;
    }
  });

  dynamicRouter.post("/do-search", async (ctx) => {
    const { content, mode = "empty" } = ctx.request.body as {
      content: string;
      mode?: string;
    };

    const text = normaliseText(content);

    if (text.replace(/\n/g, "").length > PAGES * PAGE_LENGTH) {
      ctx.status = 400;
      ctx.body = `Content cannot be longer than ${
        PAGES * PAGE_LENGTH
      } characters long.`;
      return;
    }

    if (!text.trim() || !SEARCH_MODES.includes(mode as SearchMode)) {
      ctx.status = 400;
      ctx.body = "Nothing to search for";
      return;
    }

    try {
      const { hash, goal } = await library.search(text, mode as SearchMode);
      await countBookmark();
      const { wall, shelf, book, page } = goal as Goal;
      ctx.body = {
        ref: [`@${hash}`, wall, shelf, book, page].join("."),
        highlight: formatHighlight(goal as Goal),
      };
    } catch (e: any) {
      console.error(e);
      ctx.status = e.status ?? 500;
      ctx.body = e.message;
    }
  });

  dynamicRouter.get("/random", async (ctx) => {
    try {
      const { hash, goal } = await library.random();
      await countBookmark();
      const { wall, shelf, book, page } = goal as Goal;

      ctx.status = 302;
      ctx.redirect(`/ref/${[`@${hash}`, wall, shelf, book, page].join(".")}`);
    } catch (e: any) {
      ctx.status = e.status ?? 500;
      ctx.body = e.message;
    }
  });

  dynamicRouter.post("/open-bookmark", async (ctx) => {
    if (!(ctx.request as FormidableRequest).files?.bookmark) {
      ctx.status = 400;
      ctx.body = "Missing `bookmark` file";
      return;
    }

    try {
      const buf = fs.readFileSync(
        (ctx.request as FormidableRequest).files.bookmark.path
      );
      const [page1, page2, book, shelf, wall, ...room] = buf;
      const page = page1 + page2;

      let roomStr;

      // @ts-ignore
      calculate((g) => {
        roomStr = g.Integer(new Uint8Array(room), 32).toString(32);
      });

      if (!roomStr) {
        throw new Error("Could not parse room from bookmark");
      }

      const bookmark = await getBookmark(roomStr);

      ctx.body = [bookmark.hash, wall, shelf, book, page].join(".");
      ctx.status = 200;
    } catch (e: any) {
      ctx.status = e.status ?? 500;
      ctx.body = e.message;
    }
  });

  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST;
  app.use(apiRouter(library).routes());
  app.use(staticRouter.routes());
  app.use(dynamicRouter.routes());
  app.listen(port, host);
  console.log(`listening on http://${host ?? "localhost"}:${port}`);
})();
