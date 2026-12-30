import "@fontsource/im-fell-dw-pica/latin-400.css";
import "@fontsource/im-fell-dw-pica-sc/latin-400.css";
import "./style.css";
import * as THREE from "three";
import { prepareEngine } from "./engine";
import { Game } from "./game";
import {
  addressOf,
  formatPlace,
  Goal,
  nameOf,
  openRoom,
  Place,
  placeNamed,
  placeOf,
  randomNearbyRoom,
  randomRoom,
  Room,
  searchRoom,
  urlOf,
} from "./library";
import { loadGame, saveGame } from "./save";
import { Sound } from "./sound";
import { Stage } from "./stage";
import { loadTextures } from "./textures";
import { toast } from "./ui/dom";
import { Hud } from "./ui/hud";
import { Menu, MenuItem, newGamePanel, settingsPanel } from "./ui/menu";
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

/** The book of an address, with what is known about the text in it. */
function goalOf(room: Room, { mark, page }: Place): Goal | undefined {
  if (!mark) return undefined;
  const known = room.offset === 0n ? room.origin.goal : undefined;
  const isKnown =
    known?.wall === mark.wall &&
    known.shelf === mark.shelf &&
    known.book === mark.book;
  return { ...mark, page: page ?? 1, mark: isKnown ? known.mark : undefined };
}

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
  let fault = "";
  const firstRoom = async () => {
    const at = address ?? saved?.place;
    if (!at) return randomNearbyRoom();
    try {
      return await openRoom(at.room);
    } catch (e) {
      fault = (e as Error).message;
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
  const visit = (next: Place) => {
    place = next;
    try {
      history.replaceState(null, "", urlOf(place));
    } catch {
      // the text of a whole book does not fit
      history.replaceState(null, "", "/");
    }
    keep();
  };

  const share = async () => {
    const url = location.origin + urlOf(place);
    if ("share" in navigator && matchMedia("(pointer: coarse)").matches) {
      await navigator.share({ url }).catch(() => undefined);
      return;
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
      bookmark: () => {
        try {
          addBookmark({ ...place, name: nameOf(game.room) });
          toast("Bookmark added");
        } catch {
          toast("Bookmark storage full");
        }
      },
      turned: (page) => visit({ ...place, page }),
      carry: () => game.carry(),
      carryShelf: () => game.carryShelf(),
      giveBack: () => game.giveBack(),
      closed: () => {
        game.putBack();
        visit({ room: addressOf(game.room) });
      },
    },
    sound
  );

  /** From the menu into the library. */
  const play = () => {
    playing = true;
    menu.close();
    game.start();
    if (fault) toast(fault);
    fault = "";
  };

  const travel = async (to: Promise<Room>) => {
    if (menu.isOpen) play();
    try {
      await game.travel(to);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const go = async (to: Place) => {
    const { origin, offset } = await openRoom(to.room);
    const goal = goalOf({ origin, offset }, to);
    return { origin: { ...origin, goal }, offset };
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
    (to) => void travel(go(to)),
    () => ({ room: place.room, name: nameOf(game.room) })
  );

  const hud = new Hud({
    search,
    rooms: roomPanel((name) => {
      const to = placeOfName(name);
      if (to) void travel(go(to));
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
      const { room: from, mark, goal } = carried[carried.length - 1];
      const page = goal?.page ?? 1;
      visit({ room: addressOf(from), mark, page });
      reader.open(from, mark, page, goal?.mark, true);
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
        visit({ room: addressOf(at) });
        showRoom(at);
      },
      offers: (offer) => hud.setOffer(offer),
      mode: (mode) => hud.setMode(mode),
      pointed: (mark) => hud.point(mark),
      take: (mark) => {
        const goal = game.goalAt(mark);
        const page = goal?.page ?? 1;
        visit({ room: place.room, mark, page });
        // the book leaves the shelf first
        setTimeout(
          () => reader.open(game.room, mark, page, goal?.mark, false),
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

  const resize = () => stage.resize(innerWidth, innerHeight);
  addEventListener("resize", resize);
  resize();
  const goal = address && !fault ? goalOf(room, address) : undefined;
  game.place(room, goal);

  let last = performance.now();
  let frames = 0;
  renderer.setAnimationLoop((now) => {
    // behind the menu, only as much as it takes to prepare the picture
    if (!menu.covers || frames++ < 3)
      game.update(Math.max(0, now - last) / 1000);
    last = now;
  });

  const settings = settingsPanel(sound);
  const restart = () => {
    game.restart(randomNearbyRoom());
    play();
    visit({ room: addressOf(game.room) });
  };
  const ask = newGamePanel(restart);
  const others: MenuItem[] = [
    { label: "New game", choose: () => (game.lost.size ? ask() : restart()) },
    { label: "Search", choose: search },
    { label: "Bookmarks", choose: bookmarks },
    { label: "Settings", choose: settings },
  ];
  /** The menu in the middle of a game. */
  const rest = () => {
    sound.fire(0, 0);
    menu.open([{ label: "Continue", choose: play }, ...others], play);
  };

  const begins = () => {
    play();
    visit({ room: addressOf(room) });
    if (goal) setTimeout(() => game.show(goal), 700);
  };
  const isLink =
    address &&
    !fault &&
    (!saved || formatPlace(address) !== formatPlace(saved.place));
  const first: MenuItem[] = [];
  if (isLink)
    first.push({
      label: address.mark ? "Open shared book" : "Open shared room",
      choose: begins,
    });
  if (saved)
    first.push({
      label: "Continue",
      choose: isLink
        ? async () => {
            const back = await go(saved.place).catch(() => null);
            if (back) game.place(back);
            play();
          }
        : begins,
    });
  menu.open([...first, ...others], null);
  if (import.meta.env.DEV) Object.assign(window, { game, stage, sound, menu });
}

begin().catch((e) => {
  console.error(e);
  title.classList.add("failed");
  find("#title .fault").textContent = "WebGL 2 required";
});
