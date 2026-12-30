/* The main menu: where a game starts, and where it rests. */

import { Sound } from "../sound";
import { h, iconButton, modal } from "./dom";

export type MenuItem = { label: string; choose: () => void };

/** The lamps of the picture that flicker: place and size in percent. */
const LAMPS = [
  [86.3, 57.5, 34],
  [72.6, 41.4, 22],
  [54.6, 32.3, 13],
  [59.1, 7, 13],
  [64.6, 63.3, 11],
  [61, 84.5, 11],
];
const PAGES = 7;

export class Menu {
  /** Nothing of the game can be seen. */
  covers = true;
  isOpen = true;
  private readonly list = h("nav", { "aria-label": "Main menu" });
  private readonly root: HTMLElement;
  private back: (() => void) | null = null;

  constructor(private readonly sound: Sound) {
    this.root = document.querySelector("#title") as HTMLElement;
    const scene = this.root.querySelector(".scene") as HTMLElement;
    LAMPS.forEach(([x, y, size], i) =>
      scene.append(
        h("i", {
          class: "lamp",
          style: `left:${x}%;top:${y}%;width:${size}%;animation-delay:${
            i * -0.73
          }s`,
        })
      )
    );
    for (let i = 0; i < PAGES; i++)
      scene.append(
        h("img", {
          class: "leaflet",
          src: "/art/menu-page.webp",
          alt: "",
          style: [
            `left:${26 + ((i * 37) % 48)}%`,
            `width:${1.1 + ((i * 7) % 5) * 0.32}%`,
            `animation-duration:${13 + ((i * 5) % 7)}s`,
            `animation-delay:${-i * 3.1}s`,
          ].join(";"),
        })
      );
    (this.root.querySelector(".bar") as HTMLElement).before(this.list);

    addEventListener("pointermove", (e) => {
      if (!this.isOpen || e.pointerType === "touch") return;
      this.root.style.setProperty("--x", `${e.clientX / innerWidth - 0.5}`);
      this.root.style.setProperty("--y", `${e.clientY / innerHeight - 0.5}`);
    });
    // the game must not hear the keys of the menu
    addEventListener("keydown", (e) => this.key(e), true);
    this.list.addEventListener("focusin", () => this.sound.tick());
    this.list.addEventListener("pointerover", (e) => {
      const button = (e.target as Element).closest("button");
      if (e.pointerType === "mouse" && button !== document.activeElement)
        button?.focus({ preventScroll: true });
    });
  }

  /** `back` is what the Escape key does. */
  open(items: MenuItem[], back: (() => void) | null): void {
    this.back = back;
    this.isOpen = true;
    this.list.replaceChildren(
      ...items.map(({ label, choose }) =>
        h(
          "button",
          {
            type: "button",
            click: () => {
              this.sound.start();
              this.sound.choose();
              choose();
            },
          },
          label
        )
      )
    );
    this.root.classList.remove("gone");
    this.root.classList.add("ready");
    this.root.inert = false;
    (this.list.firstElementChild as HTMLElement).focus({ preventScroll: true });
    setTimeout(() => (this.covers = this.isOpen), 500);
  }

  close(): void {
    this.isOpen = this.covers = false;
    this.root.classList.add("gone");
    this.root.inert = true;
    (document.activeElement as HTMLElement | null)?.blur();
  }

  private key(e: KeyboardEvent): void {
    if (!this.isOpen || document.querySelector("dialog:modal")) return;
    e.stopImmediatePropagation();
    const step = { ArrowDown: 1, KeyS: 1, ArrowUp: -1, KeyW: -1 }[e.code];
    if (step) {
      e.preventDefault();
      const buttons = [...this.list.children] as HTMLElement[];
      const at = buttons.indexOf(document.activeElement as HTMLElement);
      const next = at < 0 ? 0 : (at + step + buttons.length) % buttons.length;
      buttons[next]?.focus();
    } else if (e.code === "Escape" && this.back) {
      e.preventDefault();
      this.back();
    }
  }
}

const head = (title: string, dialog: () => HTMLDialogElement) =>
  h(
    "header",
    {},
    h("h2", {}, title),
    iconButton("close", "Close", () => dialog().close(), "Esc")
  );

/** A line with a slider, from 0 to 1. */
function level(name: string, value: number, change: (to: number) => void) {
  const slider = h("input", {
    type: "range",
    min: "0",
    max: "100",
    step: "5",
    value: `${Math.round(value * 100)}`,
  });
  const fill = () => slider.style.setProperty("--at", `${slider.value}%`);
  slider.addEventListener("input", () => {
    change(Number(slider.value) / 100);
    fill();
  });
  fill();
  return { slider, row: h("label", { class: "row" }, name, slider) };
}

export function settingsPanel(sound: Sound): () => void {
  const volume = level("Volume", sound.volume, (to) => sound.setVolume(to));
  volume.slider.addEventListener("change", () => sound.choose());
  const music = level("Music volume", sound.music, (to) => sound.setMusic(to));
  const rows: Node[] = [volume.row, music.row];

  const root = document.documentElement;
  const full = h("input", { type: "checkbox" });
  if (document.fullscreenEnabled) {
    full.addEventListener("change", () => {
      const change = full.checked
        ? root.requestFullscreen()
        : document.exitFullscreen();
      change.catch(() => undefined);
    });
    document.addEventListener("fullscreenchange", () => {
      full.checked = !!document.fullscreenElement;
    });
    rows.push(h("label", { class: "row" }, "Full screen", full));
  }
  const dialog: HTMLDialogElement = modal(
    "panel settings",
    "Settings",
    true,
    head("Settings", () => dialog),
    ...rows
  );
  return () => dialog.showModal();
}

/** Ask before every book returns to its shelf. */
export function newGamePanel(start: () => void): () => void {
  const dialog: HTMLDialogElement = modal(
    "panel",
    "New game",
    true,
    head("New game", () => dialog),
    h("p", {}, "Thrown and burned books return to their shelves."),
    h(
      "div",
      { class: "choice" },
      h(
        "button",
        {
          type: "button",
          class: "wide",
          click: () => {
            dialog.close();
            start();
          },
        },
        "New game"
      ),
      h(
        "button",
        { type: "button", class: "wide", click: () => dialog.close() },
        "Cancel"
      )
    )
  );
  return () => dialog.showModal();
}
