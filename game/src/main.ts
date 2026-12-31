import "@fontsource/im-fell-dw-pica/latin-400.css";
import "@fontsource/im-fell-dw-pica-sc/latin-400.css";
import "./style.css";
import * as THREE from "three";
import { prepareEngine } from "./engine";
import { Game } from "./game";
import {
  addressOf,
  nameOf,
  openRoom,
  Place,
  placeNamed,
  placeOf,
  randomNearbyRoom,
  randomRoom,
  Room,
  searchRoom,
  targetOf,
  urlOf,
} from "./library";
import { publish } from "./links";
import { loadGame, saveGame } from "./save";
import { Sound } from "./sound";
import { Stage } from "./stage";
import { loadTextures } from "./textures";
import { toast } from "./ui/dom";
import { Hud } from "./ui/hud";
import { Menu, MenuItem, settingsPanel } from "./ui/menu";
import {
  addBookmark,
  bookmarkPanel,
  loadBookmarks,
  roomPanel,
  searchPanel,
} from "./ui/panels";
import { Reader } from "./ui/reader";

const find = <T extends Element>(selector: string) =>
  document.querySelector(selector) as T;

const canvas = find<HTMLCanvasElement>("#scene");
const title = find<HTMLElement>("#title");

async function begin() {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: "high-performance",
  });
  const sound = new Sound();
  const menu = new Menu(sound);

  prepareEngine();
  const saved = loadGame();
  const address = placeOf(location);
  let at = address ?? saved?.place;
  let fault = "";
  const firstRoom = async () => {
    if (!at) return randomNearbyRoom();
    try {
      return await openRoom(at.room);
    } catch (e) {
      fault = (e as Error).message;
      if (address && saved) {
        at = saved.place;
        try {
          return await openRoom(at.room);
        } catch {
          // The saved room is also unavailable.
        }
      }
      at = undefined;
      return randomNearbyRoom();
    }
  };
  const [textures, room] = await Promise.all([
    loadTextures(Math.min(4, renderer.capabilities.getMaxAnisotropy()), (n) =>
      title.style.setProperty("--done", `${n}`)
    ),
    firstRoom(),
  ]);

  const stage = new Stage(renderer, textures);

  /** What the address bar and the share button point at. */
  let place: Place = { room: addressOf(room) };
  let playing = false;
  const keep = () => {
    if (playing) saveGame(place, game.lost);
  };
  const updateAddress = () =>
    history.replaceState(null, "", urlOf(place) ?? "/");
  const visit = (next: Place) => {
    place = next;
    keep();
    updateAddress();
    // A slow upload must never take the player back to an earlier page.
    publish(next.room)?.then(
      () => {
        if (place === next) updateAddress();
      },
      () => {
        // Play and local bookmarks still work. Share can retry the upload.
      }
    );
  };
  const here = () =>
    visit({ room: addressOf(game.room), wall: game.browsingWall });

  const share = async () => {
    const current = place;
    const upload = publish(current.room, true);
    if (upload) {
      try {
        await upload;
        if (place !== current) return;
        updateAddress();
      } catch (e) {
        toast((e as Error).message);
        return;
      }
    }
    const path = urlOf(current);
    if (!path) return toast("Couldn't create a link");
    const url = location.origin + path;
    if (navigator.share && matchMedia("(pointer: coarse)").matches) {
      try {
        await navigator.share({ url });
        return;
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast("Link copied");
    } catch {
      toast(url);
    }
  };

  const reader = new Reader(
    {
      share: () => void share(),
      bookmark: (from) => {
        if (addBookmark({ ...place, name: nameOf(from) }))
          toast("Bookmark added");
      },
      turned: (page, carried) => {
        if (carried) game.carried[game.carried.length - 1].page = page;
        visit({ ...place, page });
      },
      carry: (page) => game.carry(page),
      carryShelf: (page) => game.carryShelf(page),
      giveBack: () => game.giveBack(),
      closed: () => {
        game.putBack();
        here();
      },
    },
    sound
  );

  /** From the menu into the library. */
  const play = () => {
    playing = true;
    menu.close();
    hud.pause(false);
    game.start();
  };

  const travel = async (to: Promise<Room>, link?: Place) => {
    if (menu.isOpen) play();
    try {
      await game.travel(to, link);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const go = (to: Place, link = false) => {
    const room = openRoom(to.room);
    if (link || to.wall || to.mark) return travel(room, to);
    // A room name alone does not select the book that led to its discovery.
    return travel(
      room.then(({ origin, offset }) => ({
        origin: { ...origin, goal: undefined },
        offset,
      }))
    );
  };

  /** Rooms with a name that is too long to show, by what is shown of it. */
  const seen = new Map<string, string>();
  const placeOfName = (text: string): Place | null => {
    const short = text
      .trim()
      .toLowerCase()
      .replace(/^room\s+/, "")
      .replace("...", "…");
    const known =
      seen.get(short) ?? loadBookmarks().find((b) => b.name === short)?.room;
    return known ? { room: known } : placeNamed(text);
  };

  const search = searchPanel((text, mode) => travel(searchRoom(text, mode)));
  const bookmarks = bookmarkPanel(
    (to) => void go(to),
    () => ({ room: place.room, name: nameOf(game.room) })
  );

  const hud = new Hud({
    search,
    rooms: roomPanel((name) => {
      const to = placeOfName(name);
      if (to) void go(to, name.includes("/"));
      return !!to;
    }),
    random: () => void travel(randomRoom()),
    bookmarks,
    share: () => void share(),
    menu: () => rest(),
    turn: (steps) => game.turn(steps),
    climb: (direction) => game.climb(direction),
    open: (wall) => game.openWall(wall),
    leave: () => game.leaveShelf(),
    visit: (column, floor) => game.visit(column, floor),
    read: () => {
      const { carried } = game;
      if (!carried.length) return;
      const { room: from, mark, goal, page } = carried[carried.length - 1];
      visit({ room: addressOf(from), mark, page });
      reader.open(from, mark, page, goal?.mark, "carried");
    },
    throwBook: () => void game.throwBook(),
    burn: () => void game.burnBook(),
    warm: () => void game.warmUp(),
  });

  const showRoom = (at: Room) => {
    seen.set(nameOf(at), addressOf(at));
    hud.setRoom(nameOf(at), game.around(), (column) => game.hasFire(column));
  };

  const game: Game = new Game(
    stage,
    canvas,
    sound,
    {
      moved: (at) => {
        if (playing) visit({ room: addressOf(at) });
        showRoom(at);
      },
      offers: (offer) => hud.setOffer(offer),
      mode: (mode) => {
        hud.setMode(mode);
        if (
          (mode === "shelf" && !place.mark) ||
          (mode === "walk" && place.wall)
        )
          here();
      },
      pointed: (mark) => hud.point(mark),
      take: (mark, missing) => {
        const goal = game.goalAt(mark);
        const page = goal?.page ?? 1;
        visit({ room: place.room, mark, page });
        // the book leaves the shelf first
        setTimeout(
          () =>
            reader.open(
              game.room,
              mark,
              page,
              goal?.mark,
              missing ? "missing" : "shelf"
            ),
          230
        );
      },
      carries: (books) => hud.setCarried(books.length),
      lost: () => keep(),
      menu: () => rest(),
      far: (way) => hud.setFar(way),
      looks: (yaw) => hud.look(yaw),
    },
    room
  );
  for (const [at, books] of saved?.lost ?? [])
    game.lost.set(at, new Set(books));

  const resize = () => {
    stage.resize(innerWidth, innerHeight);
    if (document.querySelector("dialog[open]")) stage.render(0);
  };
  addEventListener("resize", resize);
  resize();
  const target = at ? targetOf(room, at) : undefined;
  game.place(room, target);
  hud.pause(true);

  let last = performance.now();
  let frames = 0;
  let paused = false;
  renderer.setAnimationLoop((now) => {
    // behind the menu, only as much as it takes to prepare the picture
    const pause = menu.isOpen || !!document.querySelector("dialog[open]");
    if (pause && !paused) game.input.release();
    paused = pause;
    if (frames++ < 3 || !paused) game.update(Math.max(0, now - last) / 1000);
    last = now;
  });

  const settings = settingsPanel(sound);
  const menuItems = (onPlay: () => void): MenuItem[] => [
    { label: "Play", choose: onPlay },
    { label: "Bookmarks", choose: bookmarks },
    { label: "Settings", choose: settings },
  ];
  /** The menu in the middle of a game. */
  const rest = () => {
    sound.fire(0, 0);
    hud.pause(true);
    menu.open(menuItems(play), play);
  };

  const begins = () => {
    play();
    visit({ ...(target ? at : undefined), room: addressOf(room) });
    if (target) game.show(target);
  };
  if (address && !fault) {
    // straight to the place; browsers allow sound after the first touch
    for (const type of ["pointerup", "keydown"])
      addEventListener(type, () => sound.start(), { once: true });
    // the first pictures take longest
    setTimeout(begins, 150);
  } else {
    menu.open(menuItems(begins), null);
    if (fault) toast(fault);
  }
  addEventListener("hashchange", () => {
    if (location.pathname === "/" && placeOf(location)) location.reload();
  });
  if (import.meta.env.DEV) Object.assign(window, { game, stage, sound, menu });
}

begin().catch((e) => {
  console.error(e);
  title.classList.add("failed");
  find("#title .fault").textContent = "WebGL 2 required";
});
