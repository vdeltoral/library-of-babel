/* The buttons around the picture. */

import { Mode, Offer } from "../game";
import { Distance, Room, Shelfmark, titleOf } from "../library";
import { h, icon, iconButton } from "./dom";
import { RoomMap } from "./map";

export type HudActions = {
  search(): void;
  random(): void;
  bookmarks(): void;
  share(): void;
  /** Returns whether the sound is off. */
  mute(): boolean;
  turn(steps: 1 | -1): void;
  climb(direction: 1 | -1): void;
  open(wall: number): void;
  leave(): void;
  /** Go to one of the rooms of the map. */
  visit(column: number, floor: number): void;
  /** What can be done with the book in the arm. */
  read(): void;
  throwBook(): void;
  burn(): void;
};

const action = (
  drawing: string,
  label: string,
  key: string,
  click: () => void
) =>
  h(
    "button",
    { type: "button", class: "action", hidden: true, click },
    icon(drawing),
    h("span", {}, label),
    h("kbd", {}, key)
  );

export class Hud {
  private readonly root: HTMLElement;
  private readonly room = h("div", { class: "plaque" });
  private readonly map: RoomMap;
  private readonly far = h("div", { class: "far", role: "status" });
  private readonly carried: HTMLElement;
  private readonly throwing: HTMLButtonElement;
  private readonly burning: HTMLButtonElement;
  private readonly volume = h("div", {
    class: "volume",
    "aria-live": "polite",
  });
  private readonly shelves: HTMLButtonElement;
  private readonly up: HTMLButtonElement;
  private readonly down: HTMLButtonElement;
  private wall = 1;

  constructor(actions: HudActions, muted: boolean) {
    const sound = iconButton("sound", "Sound", () => draw(actions.mute()));
    const draw = (off: boolean) => {
      sound.replaceChildren(icon(off ? "mute" : "sound"));
      sound.setAttribute("aria-pressed", `${!off}`);
    };
    draw(muted);

    this.shelves = action("open", "Browse", "Space", () =>
      actions.open(this.wall)
    );
    this.up = action("up", "Up", "R", () => actions.climb(1));
    this.down = action("down", "Down", "F", () => actions.climb(-1));
    this.throwing = action("throw", "Throw book", "T", actions.throwBook);
    this.burning = action("burn", "Burn book", "B", actions.burn);
    this.map = new RoomMap(actions.visit);
    this.carried = h(
      "div",
      { class: "carried", hidden: true },
      iconButton("carry", "Read book", actions.read)
    );

    this.root = h(
      "div",
      { class: "hud", "data-mode": "still" },
      this.carried,
      this.volume,
      h(
        "nav",
        {},
        iconButton("search", "Search", actions.search),
        iconButton("random", "Random book", actions.random),
        iconButton("bookmark", "Bookmarks", actions.bookmarks),
        iconButton("share", "Share", actions.share),
        sound
      ),
      h(
        "div",
        { class: "foot" },
        h(
          "div",
          { class: "offers" },
          this.up,
          this.down,
          this.shelves,
          this.throwing,
          this.burning
        ),
        h(
          "div",
          { class: "compass" },
          iconButton("turnLeft", "Turn left", () => actions.turn(-1), "Q"),
          this.map.root,
          iconButton("turnRight", "Turn right", () => actions.turn(1), "E")
        ),
        this.room
      ),
      this.far,
      h(
        "div",
        { class: "leave" },
        iconButton("close", "Close", actions.leave, "Esc")
      )
    );
    // a click must not take the keys away from the game
    this.root.addEventListener("click", (e) => {
      if (e.detail > 0) (document.activeElement as HTMLElement | null)?.blur();
    });
    document.body.append(this.root);
  }

  setRoom(
    name: string,
    around: { room: Room; column: number; floor: number }[],
    hasFire: (column: number) => boolean
  ): void {
    this.room.textContent = `Room ${name}`;
    this.map.show(around, hasFire);
  }

  look(yaw: number): void {
    this.map.look(yaw);
  }

  setCarried(on: boolean): void {
    this.carried.hidden = !on;
  }

  /** How long the way is, while it cannot be seen. */
  setFar(way: Distance | null): void {
    this.far.replaceChildren();
    if (!way) return;
    const { rooms, digits, up } = way;
    if (rooms !== undefined && rooms < 1_000_000_000n)
      this.far.append(rooms.toLocaleString("en"));
    else {
      const power = rooms === undefined ? digits : `${rooms}`.length - 1;
      this.far.append("10", h("sup", {}, power.toLocaleString("en")));
    }
    const along = way.steps && !way.steps.floors;
    this.far.append(` rooms ${along ? "away" : up ? "up" : "down"}`);
  }

  setMode(mode: Mode): void {
    this.root.dataset.mode = mode;
  }

  setOffer({ wall, stairs, rail, fire }: Offer): void {
    if (wall) this.wall = wall;
    this.shelves.hidden = !wall;
    this.up.hidden = this.down.hidden = !stairs;
    this.throwing.hidden = !rail;
    this.burning.hidden = !fire;
  }

  point(mark: Shelfmark | null): void {
    this.volume.textContent = mark ? titleOf(mark) : "";
  }
}
