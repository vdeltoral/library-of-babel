import "@fontsource/im-fell-dw-pica/latin-400.css";
import "@fontsource/im-fell-dw-pica-sc/latin-400.css";
import "./style.css";
import * as THREE from "three";
import { prepareEngine } from "./engine";
import { Game } from "./game";
import {
  addressOf,
  Goal,
  nameOf,
  openRoom,
  Place,
  placeOf,
  randomNearbyRoom,
  randomRoom,
  Room,
  searchRoom,
  urlOf,
} from "./library";
import { Sound } from "./sound";
import { Stage } from "./stage";
import { loadTextures } from "./textures";
import { toast } from "./ui/dom";
import { Hud } from "./ui/hud";
import { addBookmark, bookmarkPanel, searchPanel } from "./ui/panels";
import { Reader } from "./ui/reader";

const find = <T extends Element>(selector: string) =>
  document.querySelector(selector) as T;

const canvas = find<HTMLCanvasElement>("#scene");
const title = find<HTMLElement>("#title");
const enter = find<HTMLButtonElement>("#title button");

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

  prepareEngine();
  const address = placeOf(location);
  let lost = "";
  const firstRoom = async () => {
    if (!address) return randomNearbyRoom();
    try {
      return await openRoom(address.room);
    } catch (e) {
      lost = (e as Error).message;
      return randomNearbyRoom();
    }
  };
  const [textures, room] = await Promise.all([
    loadTextures(Math.min(4, renderer.capabilities.getMaxAnisotropy()), (n) =>
      title.style.setProperty("--done", `${n}`)
    ),
    firstRoom(),
  ]);

  const sound = new Sound();
  const stage = new Stage(renderer, textures);

  /** What the address bar and the share button point at. */
  let place: Place = { room: addressOf(room) };
  const visit = (next: Place) => {
    place = next;
    try {
      history.replaceState(null, "", urlOf(place));
    } catch {
      // the text of a whole book does not fit
      history.replaceState(null, "", "/");
    }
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
      giveBack: () => game.giveBack(),
      closed: () => {
        game.putBack();
        visit({ room: addressOf(game.room) });
      },
    },
    sound
  );

  const travel = async (to: Promise<Room>) => {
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

  const hud = new Hud(
    {
      search: searchPanel((text, mode) => void travel(searchRoom(text, mode))),
      random: () => void travel(randomRoom()),
      bookmarks: bookmarkPanel(
        (to) => void travel(go(to)),
        () => ({ room: place.room, name: nameOf(game.room) })
      ),
      share: () => void share(),
      mute: () => sound.toggle(),
      turn: (steps) => game.turn(steps),
      climb: (direction) => game.climb(direction),
      open: (wall) => game.openWall(wall),
      leave: () => game.leaveShelf(),
      visit: (column, floor) => game.visit(column, floor),
      read: () => {
        const { carried } = game;
        if (!carried) return;
        const { room: from, mark, goal } = carried;
        const page = goal?.page ?? 1;
        visit({ room: addressOf(from), mark, page });
        reader.open(from, mark, page, goal?.mark, true);
      },
      throwBook: () => void game.throwBook(),
      burn: () => void game.burnBook(),
    },
    sound.muted
  );

  const showRoom = (at: Room) =>
    hud.setRoom(nameOf(at), game.around(), (column) => game.hasFire(column));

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
      carries: (book) => hud.setCarried(!!book),
      far: (way) => hud.setFar(way),
      looks: (yaw) => hud.look(yaw),
    },
    room
  );

  const resize = () => stage.resize(innerWidth, innerHeight);
  addEventListener("resize", resize);
  resize();
  const goal = address && !lost ? goalOf(room, address) : undefined;
  game.place(room, goal);

  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    game.update(Math.max(0, now - last) / 1000);
    last = now;
  });

  title.classList.add("ready");
  enter.disabled = false;
  enter.focus({ preventScroll: true });
  enter.addEventListener("click", () => {
    title.classList.add("gone");
    enter.blur();
    setTimeout(() => title.remove(), 900);
    sound.start();
    game.start();
    if (lost) toast(lost);
    if (goal) setTimeout(() => game.show(goal), 700);
  });
  if (import.meta.env.DEV) Object.assign(window, { game, stage, sound });
}

begin().catch((e) => {
  console.error(e);
  title.classList.add("failed");
  find("#title .fault").textContent = "WebGL 2 required";
});
