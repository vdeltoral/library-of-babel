/* The buttons around the picture. */

import { Mode, Offer } from "../game";
import { Shelfmark } from "../library";
import { h, icon, iconButton } from "./dom";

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

    this.root = h(
      "div",
      { class: "hud", "data-mode": "still" },
      h("div", { class: "top" }, this.room),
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
      h("div", { class: "offers" }, this.up, this.down, this.shelves),
      h(
        "div",
        { class: "turns" },
        iconButton("turnLeft", "Turn left", () => actions.turn(-1), "Q"),
        iconButton("turnRight", "Turn right", () => actions.turn(1), "E")
      ),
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

  setRoom(name: string): void {
    this.room.textContent = `Room ${name}`;
  }

  setMode(mode: Mode): void {
    this.root.dataset.mode = mode;
  }

  setOffer({ wall, stairs }: Offer): void {
    if (wall) this.wall = wall;
    this.shelves.hidden = !wall;
    this.up.hidden = this.down.hidden = !stairs;
  }

  point(mark: Shelfmark | null): void {
    this.volume.textContent = mark
      ? `Wall ${mark.wall}, shelf ${mark.shelf}, book ${mark.book}`
      : "";
  }
}
