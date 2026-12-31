# Library of Babel

A walkable, isometric Library of Babel for the browser. A fork of [tdjsnelling/babel](https://github.com/tdjsnelling/babel) (GPL-3.0). The game in `game/` asks for pages in one of two ways: from the JSON API of a Koa server, or from a web worker that runs the same library code (the Pages build).

## Layout

| Path | Holds |
|---|---|
| `src/babel.ts`, `src/search.ts` | Upstream's page and search maths, with faster reduction |
| `src/library.ts` | Rooms, addresses, anchors and page ranges for the game |
| `src/service.ts` | The questions of the game, for the server and the worker. It must run in a browser: no Node modules here, nor in `library.ts`, `babel.ts` or `search.ts` |
| `src/api.ts` | `/api/room`, `/api/book`, `/api/random`, `/api/search` |
| `src/index.ts` | The Koa app: the game, the API and upstream's text pages |
| `src/store.ts` | Key-value store: S3 if `AWS_REGION` and `BUCKET_NAME` are set, else files in `DATA_DIR` |
| `links/` | Cloudflare Worker, private R2 room cache and SQLite Durable Object index for Pages. See `links/README.md` |
| `game/src/links.ts`, `src/room-link.ts` | Convert between local recipes and public room IDs |
| `game/` | The client: three.js, Vite, TypeScript without a framework |
| `game/src/engine.ts`, `engine.worker.ts` | Who answers: the server, or the worker if `LOCAL_ENGINE` is set |
| `game/src/layout.ts` | Measurements of a room, in metres. All geometry uses them |
| `game/src/game.ts` | The rules: modes, camera, travel between rooms and floors |
| `game/src/cells.ts` | The 3 × 3 rooms that are drawn. The librarian stays near the origin and the rooms move |
| `game/src/render/` | Materials (`ink.ts`) and geometry |
| `game/src/ui/` | HTML over the picture: main menu, buttons, map, reader, search, bookmarks |
| `game/src/save.ts` | The current game in `localStorage`: the place, and the books that were thrown or burned |
| `game/src/sound.ts` | All sound. Effects are made with Web Audio, the music is a file |
| `art/` | The source drawings |
| `tools/pack_art.py` | Packs `art/` into `game/public/art/` and `game/src/art.json`. Never edit those two by hand |

## Commands

```
yarn install --frozen-lockfile --ignore-engines
yarn build                                    # server to dist/src, game to dist/game
yarn build:pages                              # game without a server, to dist/pages
yarn test                                     # needs a build first
yarn lint
yarn dev:game                                 # game with live reload, needs the server on port 3000
uv run tools/pack_art.py [walls tiles spines props librarian interface]
HOST=127.0.0.1 PORT=3000 DATA_DIR=./data yarn start
```

## Facts

- 32 characters, 4 walls, 5 shelves, 32 books, 410 pages, 40 lines, 80 characters. A book's text is its position times a constant, modulo 32^1312000 - 1.
- The library is cyclic: the room west of room `1` is `0`, the last one. Up and down are 1024 rooms apart.
- A room address is a short base-32 number (`a3f`), a count from the end (`0`, `-1`), or an anchor with an offset (`@id+5`). An anchor is a stored recipe of about 100 bytes, because a full room number takes 1.3 MB.
- Links use `/at/<room>`, `/at/<room>.<wall>` or `/at/<room>.<wall>.<shelf>.<book>[.<page>]`. They open the room, wall or book directly, even when the save matches. A book opens on page 1 if the link omits the page.
- Rooms are numbered from 1. The game shows rooms `0`, `-1` and so on with the ends of their real numbers, `1j6cp…6cpj6`.
- `/fullref.html#<room>.<wall>.<shelf>.<book>.<page>` shows the whole room number as plain text. Tom Snelling's `/fullref/` and `/ref/` take the same number.
- Word highlights use `src/public/words.txt`, as the text pages do, but with a hand-made list for words of two letters.
- Work on `master`. There are no feature branches.
- `/` serves the game only if `dist/game/index.html` exists when the server starts. Upstream's home page is always at `/text`.
- The browser engine, saves and bookmarks use `@~r<seed>` or `@~s<seed><mode><text>`. Pages links use `@` and a 32-digit hex ID. Keep recipes out of the address bar and full reference links. Koa uses its own 12-digit IDs.
- About half of the hallways have a fireplace instead of a tall mirror (`hasFire` in `game/src/decor.ts`).
- `Game.update` sets `shared.uTime`, the clock of every shader. Without it, fires and moths stand still.
- A raven visits after some minutes or rooms (`game/src/raven.ts`). On the dev server, `game.raven.due = -1` in the console calls it.
- Play resumes the saved game or starts one if there is no save. A thrown or burned book leaves a gap on its shelf in the player's save. Links and the text pages still show the book.
- The public site is the Cloudflare Pages project `thelibraryofbabel`, at `thelibraryofbabel.pages.dev`. It has no Git build: run `yarn build:pages`, then from a folder outside this repo `wrangler pages deploy <repo>/dist/pages --project-name thelibraryofbabel --branch main`. Inside the repo, wrangler rewrites `package.json` and adds config files. Do not add a long cache time for `/assets/*`: Pages answers a missing file with `index.html` and status 200, and during a deploy a browser would keep that answer.
- Page contents differ from libraryofbabel.info, which uses another algorithm. Do not copy its code: it has no license.
- The sound effects are synthesized because the repo is public and GPL: do not add recordings without a license that permits it. The music was made for this game with ACE Music v1 Flash, whose license claims no rights in its output. `tools/pack_music.sh <loop.flac>` packs it, and `MUSIC` in `game/src/sound.ts` holds its length.
- `docs/` holds the pictures in the README.
- The art is original. Do not add assets, characters or names from other games.
