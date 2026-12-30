import Router from "@koa/router";
import { Context } from "koa";
import { Library, LibraryError } from "./library";
import { Service } from "./service";

// a page is a fact, not a record: it can be kept for good
const keep = (ctx: Context) => {
  ctx.remove("ETag");
  ctx.set("Cache-Control", "public, max-age=31536000, immutable");
};

export function apiRouter(library: Library): Router {
  const router = new Router({ prefix: "/api" });
  const service = new Service(library);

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

  router.get("/room/:id", async (ctx) => {
    ctx.body = await service.room(ctx.params.id);
    keep(ctx);
  });

  router.get("/book/:room/:shelfmark/:pages", async (ctx) => {
    const { room, shelfmark, pages } = ctx.params;
    ctx.body = await service.book(room, shelfmark, pages);
    keep(ctx);
  });

  router.get("/number/:room", async (ctx) => {
    ctx.body = await service.number(ctx.params.room);
    keep(ctx);
  });

  router.post("/random", async (ctx) => {
    ctx.body = await service.random();
  });

  router.post("/search", async (ctx) => {
    ctx.body = await service.search(ctx.request.body);
  });

  return router;
}
