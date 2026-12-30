# Library of Babel

A walkable, isometric Library of Babel for the browser. A fork of [tdjsnelling/babel](https://github.com/tdjsnelling/babel) (GPL-3.0). A Koa server works out the pages. The game in `game/` is a client of its JSON API.

## Layout

| Path | Holds |
|---|---|
| `src/babel.ts`, `src/search.ts` | Upstream's page and search maths, with faster reduction |
| `src/library.ts` | Rooms, addresses, anchors and page ranges for the game |
| `src/api.ts` | `/api/room`, `/api/book`, `/api/random`, `/api/search` |
| `src/index.ts` | The Koa app: the game, the API and upstream's text pages |
| `src/store.ts` | Key-value store: S3 if `AWS_REGION` and `BUCKET_NAME` are set, else files in `DATA_DIR` |
| `game/` | The client: three.js, Vite, TypeScript without a framework |
| `game/src/layout.ts` | Measurements of a room, in metres. All geometry uses them |
| `game/src/game.ts` | The rules: modes, camera, travel between rooms and floors |
| `game/src/cells.ts` | The 3 × 3 rooms that are drawn. The librarian stays near the origin and the rooms move |
| `game/src/render/` | Materials (`ink.ts`) and geometry |
| `game/src/ui/` | HTML over the picture: buttons, reader, search, bookmarks |
| `art/` | The source drawings |
| `tools/pack_art.py` | Packs `art/` into `game/public/art/` and `game/src/art.json`. Never edit those two by hand |

## Commands

```
yarn install --frozen-lockfile --ignore-engines
yarn build                                    # server to dist/src, game to dist/game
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
- Links to a place are `/at/<room>[.<wall>.<shelf>.<book>.<page>]`.
- `/` serves the game only if `dist/game/index.html` exists when the server starts. Upstream's home page is always at `/text`.
- Page contents differ from libraryofbabel.info, which uses another algorithm. Do not copy its code: it has no license.
- The art is original. Do not add assets, characters or names from other games.
